"""In-memory relay between one Factory Lab screen and the phones in the room.

The lab (host) creates a room and shows its code as a QR. Phones join with the
code, read the current advisory and post one reply to it. The host reads replies
and presence, then publishes the outcome. Nothing is written to disk or logged.

Transport: long-polling, not SSE. Cloud Run runs this service as one instance
with 40 concurrent requests, and every open SSE stream would hold one of those
slots for as long as the phone is on the page. Here a poll is held for at most
``HOLD_S`` (well under the 60 s idle limit) and only ``MAX_WAITERS`` polls are
held at once. Any further poll returns at once with ``poll_after_ms``, so a full
room degrades to short polling instead of starving the dashboard. Each response
is a complete snapshot, so a phone that lost its connection needs no replay and
there is no per-phone queue to bound. Plain request/response also behaves the
same over HTTP/1.1, HTTP/2 and proxies that buffer streams.

All state changes run on the event loop without awaiting, so no lock is needed
and none is shared with the rest of the app.
"""
import asyncio
from collections import OrderedDict
from dataclasses import dataclass, field
import hmac
import re
import secrets
import time
import unicodedata

# No vowels except A/Y and none of 0/O, 1/I/L, 2/Z, 5/S, 8/B, 6/G/U/V/E.
ALPHABET = "3479ACDFHJKMNPQRTWXY"
CODE_LEN = 5
MAX_ROOMS = 40
MAX_PHONES = 30
MAX_WAITERS = 20           # held polls across all rooms (the instance serves 40 requests)
HOST_RESERVED = 5          # of those, slots phones may not take, so lab screens stay live
MAX_TEXTS = 8              # free-text replies waiting for the lab to read them
MAX_TEXT_LEN = 80
MAX_BODY = 16 * 1024
HOLD_S = 20.0
TICK_S = 1.0               # how often a held poll checks for expiry and lost clients
PRESENT_S = 8.0            # a phone counts as present this long after its last poll
HOST_AWAY_S = 12.0
EMPTY_TTL_S = 120.0        # no host contact and nobody ever joined
IDLE_TTL_S = 15 * 60.0     # no host contact
MAX_AGE_S = 4 * 3600.0
CLOSED_TTL_S = 90.0        # a closed room answers "closed" for this long, then 404
NO_REPLY = "noreply"       # the reply id a phone sends to carry on without answering
PROTOCOL = 2               # the decision protocol a lab screen must state; an older tab runs without phones


class LiveError(Exception):
    def __init__(self, status, code, message, retry_after=None):
        super().__init__(message)
        self.status, self.code, self.message, self.retry_after = status, code, message, retry_after


class RateLimiter:
    """Token buckets in a bounded LRU. Keys are never written anywhere."""

    def __init__(self, clock, max_keys=2000):
        self.clock, self.max_keys, self.buckets = clock, max_keys, OrderedDict()

    def take(self, kind, key, burst, per_s, message="Too many requests. Wait a moment and try again."):
        now = self.clock()
        tokens, last = self.buckets.pop((kind, key), (float(burst), now))
        tokens = min(float(burst), tokens + (now - last) * per_s)
        allowed = tokens >= 1
        self.buckets[(kind, key)] = (tokens - 1 if allowed else tokens, now)
        while len(self.buckets) > self.max_keys:
            self.buckets.popitem(last=False)
        if not allowed:
            raise LiveError(429, "slow_down", message, max(1, round((1 - tokens) / per_s)))


def normalise_code(code):
    return re.sub(r"[\s-]+", "", code or "").upper()[:12]


def clean_text(text):
    """Keep letters, marks, digits and basic punctuation; drop long numbers.

    A reply only ever needs "yes", "no" or a few minutes. Runs of five or more
    digits (a phone or ID number) are removed rather than relayed. Clients must
    still render the result as text, never as markup.
    """
    text = unicodedata.normalize("NFC", str(text or ""))
    kept = "".join(c if unicodedata.category(c)[0] in "LMN" or c in " .,?!'-:" or c in "\u200c\u200d" else " " for c in text)
    kept = re.sub(r"\d(?:[ .,:-]*\d){4,}", " ", kept)
    return re.sub(r"\s+", " ", kept).strip()[:MAX_TEXT_LEN]


def is_whole(text, words):
    """False when cleaning or the length limit dropped anything: "yes" plus a thumbs-down is not "yes"."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", str(text or ""))).strip() == words


@dataclass
class Phone:
    token: str
    label: str
    last_seen: float
    waiting: int = 0


@dataclass
class Reply:
    phone: str              # phone token
    label: str
    option: str | None      # quick-reply id, or None for free text
    text: str
    status: str             # counted | reading | unclear
    note: dict | None = None  # sender-only feedback when unclear (e.g. allowed range)
    offer: dict | None = None  # sender-only reply to tap that settles what the text left open
    rev: int = 0            # which typed attempt this is; a read for an older one never touches it


@dataclass
class Round:
    """One advisory and what the phones answered."""
    advisory: dict
    mode: str               # first | vote
    vote_s: float
    replies: dict = field(default_factory=dict)      # phone token -> Reply
    reached: dict = field(default_factory=dict)      # option -> (count, order it reached it)
    order: int = 0
    ends_at: float | None = None
    decision: dict | None = None
    no_votes: bool = False
    asked: tuple = ()       # (mode, vote_s) the lab asked for; a vote may fall back to "first"
    revs: int = 0           # typed attempts so far

    def tally(self):
        counts = {o["id"]: 0 for o in self.advisory["options"]}
        for r in self.replies.values():
            if r.option is not None:
                counts[r.option] += 1
        return counts


class Room:
    def __init__(self, code, now):
        self.code = code
        self.host_token = secrets.token_urlsafe(24)
        self.phones: dict[str, Phone] = {}
        self.joined_total = 0
        self.created = self.host_seen = now
        self.host_waiting = 0
        self.closed_at = None
        self.state = {"phase": "waiting"}
        self.round: Round | None = None
        self.outcome = None
        self.run = None         # the lab's shift this room shows; a new one starts empty
        self.seq = 0            # number of the last publication taken; a lower one arrived late
        # Start at a random point so a version from an earlier server never matches.
        self.v_host = self.v_phone = secrets.randbelow(10**6) + 1
        self.changed = asyncio.Event()
        self._present = 0
        self._host_away = False

    def bump(self, host=True, phone=True):
        self.v_host += host
        self.v_phone += phone
        self.changed.set()
        self.changed = asyncio.Event()

    def present(self, now):
        return sum(1 for p in self.phones.values() if p.waiting or now - p.last_seen < PRESENT_S)

    def host_is_away(self, now):
        return not self.host_waiting and now - self.host_seen > HOST_AWAY_S

    def close(self, now):
        if self.closed_at is None:
            self.closed_at = now
            self.round = self.outcome = None
            self.bump()

    def expired(self, now):
        if self.closed_at is not None:
            return now - self.closed_at > CLOSED_TTL_S
        quiet = 0 if self.host_waiting else now - self.host_seen
        return quiet > (IDLE_TTL_S if self.joined_total else EMPTY_TTL_S) or now - self.created > MAX_AGE_S

    def tick(self, now):
        """Apply everything that depends on time: vote end, presence, lab away."""
        present = self.present(now)
        if present != self._present:
            self._present = present
            # Phones only show the head count during a vote.
            self.bump(phone=bool(self.round and self.round.mode == "vote"))
        away = self.host_is_away(now)
        if away != self._host_away:
            self._host_away = away
            self.bump(host=False)
        r = self.round
        if not r or r.mode != "vote" or r.decision:
            return
        if r.ends_at is None:
            if present:         # the countdown starts when somebody can vote
                r.ends_at = now + r.vote_s
                self.bump()
            return
        voters = {t for t, x in r.replies.items() if x.option is not None}
        here = {t for t, p in self.phones.items() if p.waiting or now - p.last_seen < PRESENT_S}
        everyone = len(voters) >= 2 and here <= voters
        if now >= r.ends_at or everyone:
            self._finish_vote(r)

    def _finish_vote(self, r):
        counts = r.tally()
        top = max(counts.values(), default=0)
        if not top:
            # Nobody voted: let the first reply decide, so the story can go on.
            r.mode, r.no_votes, r.ends_at = "first", True, None
        else:
            tied = [o for o, c in counts.items() if c == top]
            winner = min(tied, key=lambda o: r.reached[o][1])
            r.decision = {"by": "vote", "option": winner, "text": None, "label": None, "tie": len(tied) > 1, "phone": None}
        self.bump()


class Hub:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.rooms: dict[str, Room] = {}
        self.waiters = 0
        self.limits = RateLimiter(clock)

    # ---- rooms ----
    def sweep(self):
        now = self.clock()
        for code in [c for c, r in self.rooms.items() if r.expired(now)]:
            self.rooms.pop(code).close(now)

    def create(self, client):
        self.limits.take("create", client, 12, 0.1)
        self.sweep()
        now = self.clock()
        if len(self.rooms) >= MAX_ROOMS:
            # Make space by dropping the quietest room that nobody is using.
            idle = [r for r in self.rooms.values() if not r.present(now)]
            if not idle:
                raise LiveError(503, "rooms_full", "All phone rooms are in use. Try again in a few minutes.", 60)
            oldest = min(idle, key=lambda r: r.host_seen)
            self.rooms.pop(oldest.code).close(now)
        while True:
            code = "".join(secrets.choice(ALPHABET) for _ in range(CODE_LEN))
            if code not in self.rooms:
                break
        room = self.rooms[code] = Room(code, now)
        return room

    def find(self, code):
        room = self.rooms.get(normalise_code(code))
        if room and room.expired(self.clock()):
            self.rooms.pop(room.code).close(self.clock())
            room = None
        if not room:
            raise LiveError(404, "room_gone", "This room is no longer open. Scan the new code on the lab screen.")
        return room

    def host(self, code, token):
        room = self.find(code)
        if not token or not hmac.compare_digest(room.host_token.encode(), token.encode("utf-8", "replace")):
            raise LiveError(403, "not_host", "Only the lab screen that opened this room can do that.")
        room.host_seen = self.clock()
        return room

    def phone(self, code, token):
        room = self.find(code)
        phone = room.phones.get(token or "")
        if not phone:
            raise LiveError(403, "not_joined", "Join this room first.")
        phone.last_seen = self.clock()
        return room, phone

    def join(self, code, client, token=None):
        # Everyone in a judging room can share one address, so allow a crowd.
        self.limits.take("join", client, 40, 1.0)
        now = self.clock()
        try:
            room = self.find(code)
        except LiveError:
            # Wrong codes cost more, which makes guessing one pointless.
            self.limits.take("miss", client, 10, 0.1)
            raise
        if room.closed_at is not None:
            raise LiveError(404, "room_gone", "This room is no longer open. Scan the new code on the lab screen.")
        phone = room.phones.get(token or "")
        if not phone:
            if len(room.phones) >= MAX_PHONES:
                # Reuse the place of a phone that left and holds no reply.
                held = set(room.round.replies) if room.round else set()
                gone = [p for p in room.phones.values() if not p.waiting and now - p.last_seen > 60 and p.token not in held]
                if not gone:
                    raise LiveError(409, "room_full", f"This room already has {MAX_PHONES} phones.")
                room.phones.pop(min(gone, key=lambda p: p.last_seen).token)
            room.joined_total += 1
            phone = Phone(secrets.token_urlsafe(18), f"Phone {room.joined_total}", now)
            room.phones[phone.token] = phone
        phone.last_seen = now
        room.tick(now)
        return room, phone

    # ---- host actions ----
    def publish(self, room, state=None, advisory=None, outcome=None, run=None, seq=None):
        """Replace any of the published parts. A different ``run`` starts a new shift.

        Sending the same message again, say after its answer was lost, keeps the round,
        its replies, its decision and its vote clock: only a new run id clears them.
        A message is numbered once and keeps its number when it is sent again, so one that
        was already taken, or that arrives after a newer one, changes nothing.
        """
        self.limits.take("host", room.code, 30, 5.0)
        self._open(room)
        if seq is not None:
            if seq <= room.seq:
                return
            room.seq = seq
        if run is not None and run != room.run:
            room.round = room.outcome = None
            room.run = run
        if state is not None:
            room.state = state
            # The lab moved past the warning: nobody can answer it any more, so nothing can contradict
            # what the lab already did.
            if state.get("phase") != "alert" and advisory is None and room.round and not room.round.decision:
                room.round = None
        if advisory is not None:
            mode, vote_s = advisory.pop("mode"), advisory.pop("vote_s")
            current = room.round
            # The same warning sent again keeps its answers and its vote clock. Only a new warning,
            # or a different way of answering one nobody has answered yet, starts a new round.
            if current and current.advisory["id"] == advisory["id"] and (
                    current.replies or current.decision or current.asked == (mode, vote_s)):
                current.advisory = {**advisory, "options": current.advisory["options"]}  # answers stand
            else:
                room.round = Round(advisory, mode, vote_s, asked=(mode, vote_s))
            room.outcome = None
        if outcome is not None:
            room.outcome = outcome
        room.bump()
        room.tick(self.clock())

    def settle(self, room, advisory_id, option=None, summary=None, decision_kind=None, minutes=None, start_clock=None, reason=None):
        """The lab screen answered the advisory, or carried on without a reply.

        Whatever reached the relay first stands: a phone's tap, a read text or this.
        The lab applies the decision this returns, never its own guess.
        """
        self.limits.take("host", room.code, 30, 5.0)
        # Time first, as for a tap: a vote that has ended decides before the lab can.
        room.tick(self.clock())
        r = self._round(room, advisory_id)
        if not r.decision:
            r.decision = {
                "by": "lab",
                "option": option,
                "text": None,
                "label": None,
                "tie": False,
                "phone": None,
                "summary": summary,
                "kind": decision_kind,
                "minutes": minutes,
                "start_clock": start_clock,
                "reason": reason,
            }
            room.bump()
        return r.decision

    def read_text(self, room, advisory_id, label, understood, rev, summary=None, decision_kind=None, minutes=None, start_clock=None,
                  note=None, offer=None, reason=None):
        """The lab validated a free-text reply: publish only the normalised decision.

        ``rev`` names the typed attempt that was read, so a read of an older attempt never
        touches the text that replaced it.
        """
        self.limits.take("host", room.code, 30, 5.0)
        r = self._round(room, advisory_id)
        reply = next((x for x in r.replies.values()
                      if x.label == label and x.status == "reading" and x.rev == rev), None)
        if not reply:
            raise LiveError(409, "reply_gone", "That reply is no longer waiting.")
        reply.status = "counted" if understood else "unclear"
        reply.note = None if understood else note
        reply.offer = None if understood else offer
        if understood and not r.decision:
            r.decision = {
                "by": "phone",
                "option": None,
                "text": None,
                "label": reply.label,
                "tie": False,
                "phone": reply.phone,
                "summary": summary,
                "kind": decision_kind,
                "minutes": minutes,
                "start_clock": start_clock,
                "reason": reason,
                "rev": rev,
            }
        room.bump()
        return r.decision

    # ---- phone actions ----
    def reply(self, room, phone, advisory_id, option=None, text=None):
        """One reply per phone per advisory. A repeat returns the first one."""
        self.limits.take("reply", phone.token, 8, 0.5)
        self._open(room)
        now = self.clock()
        room.tick(now)
        r = self._round(room, advisory_id)
        mine = r.replies.get(phone.token)
        if mine and mine.status != "unclear":
            return mine
        if r.decision:
            raise LiveError(409, "already_decided", "The decision was already made.")
        if option == NO_REPLY:
            # "Continue without a reply" from a phone: the plan stays, as when the lab carries on.
            if r.mode == "vote":
                raise LiveError(422, "vote_needs_option", "Tap one of the replies to vote.")
            r.replies[phone.token] = Reply(phone.token, phone.label, None, "", "counted")
            r.decision = {"by": "phone", "option": None, "text": None, "label": phone.label, "tie": False, "phone": phone.token,
                          "kind": "noreply"}
            room.bump()
            return r.replies[phone.token]
        if option is not None:
            if option not in {o["id"] for o in r.advisory["options"]}:
                raise LiveError(422, "unknown_option", "Choose one of the replies shown.")
            mine = Reply(phone.token, phone.label, option, "", "counted")
        else:
            if r.mode == "vote":
                raise LiveError(422, "vote_needs_option", "Tap one of the replies to vote.")
            words = clean_text(text)
            if not words:
                raise LiveError(422, "empty", "Type a short reply, for example: yes, no or 15 minutes.")
            if sum(1 for x in r.replies.values() if x.status == "reading") >= MAX_TEXTS:
                raise LiveError(429, "busy", "Many replies are waiting. Tap one of the buttons.", 2)
            # A reply that lost something on the way never reaches the lab. The phone is asked again.
            r.revs += 1
            mine = (Reply(phone.token, phone.label, None, words, "reading", rev=r.revs) if is_whole(text, words)
                    else Reply(phone.token, phone.label, None, "", "unclear", rev=r.revs))
        r.replies[phone.token] = mine
        if option is not None:
            r.order += 1
            r.reached[option] = (r.tally()[option], r.order)
            if r.mode == "first":
                r.decision = {"by": "phone", "option": option, "text": None, "label": phone.label, "tie": False, "phone": phone.token}
        room.bump()
        room.tick(now)
        return mine

    # ---- views ----
    def host_view(self, room):
        now = self.clock()
        out = {"v": room.v_host, "code": room.code, "closed": room.closed_at is not None,
               "present": room.present(now), "joined": room.joined_total, "seq": room.seq, "round": None}
        r = room.round
        if r:
            out["round"] = {
                "id": r.advisory["id"], **self._vote(r, now), "decision": self._decision(r),
                "texts": [{"label": x.label, "text": x.text, "rev": x.rev} for x in r.replies.values() if x.status == "reading"],
            }
        return out

    def phone_view(self, room, phone):
        now = self.clock()
        out = {"v": room.v_phone, "code": room.code, "closed": room.closed_at is not None, "you": phone.label,
               "lab_away": room.host_is_away(now), "state": room.state, "round": None, "outcome": room.outcome}
        r = room.round
        if r:
            mine = r.replies.get(phone.token)
            decision = self._decision(r)
            if decision:
                decision["yours"] = r.decision["phone"] == phone.token
            out["round"] = {
                "advisory": r.advisory, **self._vote(r, now), "decision": decision,
                "mine": {
                    "option": mine.option,
                    "text": mine.text,
                    "status": mine.status,
                    **({"note": mine.note} if mine.status == "unclear" and mine.note else {}),
                    **({"offer": mine.offer} if mine.status == "unclear" and mine.offer else {}),
                } if mine else None,
                "present": room.present(now),
            }
        return out

    @staticmethod
    def _vote(r, now):
        tally = r.tally()
        return {"mode": r.mode, "no_votes": r.no_votes, "tally": tally, "votes": sum(tally.values()),
                # Relative, because phone clocks are often wrong.
                "seconds_left": round(max(0.0, r.ends_at - now), 1) if r.ends_at is not None and not r.decision else None}

    @staticmethod
    def _decision(r):
        if not r.decision:
            return None
        return {**{k: v for k, v in r.decision.items() if k != "phone"}, "text": None}

    # ---- waiting ----
    async def wait(self, room, since, role, phone=None, gone=None, hold=HOLD_S):
        """Hold a poll until the caller's view differs from ``since``.

        Returns False when there is no free slot, so the caller should poll
        again after a short pause instead.
        """
        def version():
            return room.v_host if role == "host" else room.v_phone

        room.tick(self.clock())
        if hold <= 0 or version() != since or room.closed_at is not None:
            return True
        if self.waiters >= MAX_WAITERS - (0 if role == "host" else HOST_RESERVED):
            return False
        self.waiters += 1
        if role == "host":
            room.host_waiting += 1
        else:
            phone.waiting += 1
        end = self.clock() + hold
        try:
            while True:
                changed = room.changed
                now = self.clock()
                room.tick(now)
                if version() != since or room.closed_at is not None or now >= end:
                    return True
                pause = min(TICK_S, end - now)
                r = room.round
                if r and r.ends_at is not None and not r.decision:
                    pause = min(pause, max(0.02, r.ends_at - now))
                try:
                    await asyncio.wait_for(changed.wait(), pause)
                except asyncio.TimeoutError:
                    if gone is not None and await gone():
                        return True
        finally:
            self.waiters -= 1
            if role == "host":
                room.host_waiting -= 1
                room.host_seen = self.clock()
            else:
                phone.waiting -= 1
                phone.last_seen = self.clock()

    # ---- helpers ----
    @staticmethod
    def _open(room):
        if room.closed_at is not None:
            raise LiveError(404, "room_gone", "This room is closed.")

    def _round(self, room, advisory_id):
        self._open(room)
        r = room.round
        if not r or r.advisory["id"] != advisory_id:
            raise LiveError(409, "advisory_closed", "That warning is no longer open.")
        return r
