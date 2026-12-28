"""Phone relay: room rules on a fake clock, then the HTTP surface."""
import asyncio
import json
import time

from fastapi import FastAPI
import httpx
import pytest

from urjalens_api import live
from urjalens_api.live import Hub, LiveError
from urjalens_api.routes import live as routes


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def words(text):
    return {"en": text, "ta": text, "hi": text}


def advisory(id="hold-2", mode="first", vote_s=20):
    return {"id": id, "kind": "prestart_hold", "title": words("Heat 3"), "ask": words("Start later?"), "text": words("Moulds are late."),
            "options": [{"id": i, "label": words(i)} for i in ("accept", "modify", "reject")],
            "clock": "08:42", "deadline": "08:46", "allow_text": True, "mode": mode, "vote_s": vote_s}


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def hub(clock):
    return Hub(clock)


def error(code, fn, *args, **kwargs):
    with pytest.raises(LiveError) as caught:
        fn(*args, **kwargs)
    assert caught.value.code == code
    return caught.value


def rev(hub, room, label="Phone 1"):
    """The typed attempt of ``label`` the lab is asked to read."""
    return next(t["rev"] for t in hub.host_view(room)["round"]["texts"] if t["label"] == label)


def room_with(hub, phones=1, **kw):
    room = hub.create("lab")
    members = [hub.join(room.code, "wifi")[1] for _ in range(phones)]
    hub.publish(room, advisory=advisory(**kw))
    return (room, *members)


# ---------- rooms ----------

def test_code_is_short_unambiguous_and_forgiving(hub):
    room = hub.create("lab")
    assert len(room.code) == 5 and not set(room.code) & set("0O1IL2Z5S8B6G")
    typed = f" {room.code[:2].lower()}-{room.code[2:].lower()} "
    assert hub.join(typed, "wifi")[0] is room


def test_empty_room_expires_sooner_than_a_used_one(hub, clock):
    empty, used = hub.create("a"), hub.create("b")
    hub.join(used.code, "wifi")
    clock.t += live.EMPTY_TTL_S + 1
    error("room_gone", hub.find, empty.code)
    assert hub.find(used.code) is used
    clock.t += live.IDLE_TTL_S
    error("room_gone", hub.find, used.code)
    assert not hub.rooms


def test_room_has_an_absolute_age_limit(hub, clock):
    room = hub.create("lab")
    for _ in range(int(live.MAX_AGE_S // 100) + 1):
        clock.t += 100
        if room.code in hub.rooms and not room.expired(clock()):
            hub.host(room.code, room.host_token)
    error("room_gone", hub.find, room.code)


def test_room_count_is_bounded_and_active_rooms_survive(hub, clock):
    active = hub.create("c0")
    hub.join(active.code, "wifi")
    for i in range(live.MAX_ROOMS + 5):
        clock.t += 0.1
        active.phones[next(iter(active.phones))].last_seen = clock()
        hub.create(f"c{i}")
    assert len(hub.rooms) == live.MAX_ROOMS
    assert hub.find(active.code) is active
    for room in hub.rooms.values():
        if not room.phones:
            hub.join(room.code, f"w-{room.code}")
    error("rooms_full", hub.create, "one-more")


def test_phones_per_room_are_bounded_and_a_left_place_is_reused(hub, clock):
    room = hub.create("lab")
    for i in range(live.MAX_PHONES):
        hub.join(room.code, f"p{i}")
    error("room_full", hub.join, room.code, "late")
    clock.t += 61
    hub.host(room.code, room.host_token)
    assert hub.join(room.code, "late")[1].label == f"Phone {live.MAX_PHONES + 1}"
    assert len(room.phones) == live.MAX_PHONES


def test_reconnect_keeps_the_same_seat_and_reply(hub):
    room, phone = room_with(hub)
    hub.reply(room, phone, "hold-2", "reject")
    again = hub.join(room.code, "mobile-data", phone.token)[1]
    assert again is phone and room.joined_total == 1
    assert hub.phone_view(room, again)["round"]["mine"]["option"] == "reject"


def test_presence_drops_after_a_phone_goes_quiet(hub, clock):
    room, a, b = room_with(hub, 2)
    room.tick(clock())
    assert hub.host_view(room)["present"] == 2
    clock.t += live.PRESENT_S - 1
    hub.phone(room.code, b.token)
    clock.t += 2
    version = room.v_host
    room.tick(clock())
    assert hub.host_view(room)["present"] == 1 and room.v_host > version


def test_phone_learns_when_the_lab_screen_goes_away(hub, clock):
    room, phone = room_with(hub)
    version = room.v_phone
    clock.t += live.HOST_AWAY_S + 1
    room.tick(clock())
    assert room.v_phone > version and hub.phone_view(room, phone)["lab_away"]


# ---------- roles ----------

def test_a_phone_can_never_act_as_host(hub):
    room, phone = room_with(hub)
    for token in (phone.token, "", None, room.code, "é"):
        error("not_host", hub.host, room.code, token)
    assert room.host_token not in json.dumps(hub.phone_view(room, phone))
    assert phone.token not in json.dumps(hub.host_view(room))
    error("not_joined", hub.phone, room.code, room.host_token)


# ---------- replies ----------

def test_first_valid_reply_decides(hub):
    room, a, b = room_with(hub, 2)
    error("unknown_option", hub.reply, room, a, "hold-2", "launch")
    hub.reply(room, b, "hold-2", "accept")
    error("already_decided", hub.reply, room, a, "hold-2", "reject")
    assert hub.host_view(room)["round"]["decision"] == {"by": "phone", "option": "accept", "text": None, "label": "Phone 2", "tie": False}
    assert hub.phone_view(room, b)["round"]["decision"]["yours"]
    assert not hub.phone_view(room, a)["round"]["decision"]["yours"]


def test_repeated_reply_returns_the_first_one(hub):
    room, phone = room_with(hub, mode="vote")
    first = hub.reply(room, phone, "hold-2", "accept")
    version = room.v_host
    assert hub.reply(room, phone, "hold-2", "reject") is first
    assert room.v_host == version and room.round.tally() == {"accept": 1, "modify": 0, "reject": 0}


def test_reply_to_an_old_advisory_is_refused(hub):
    room, phone = room_with(hub)
    hub.publish(room, advisory=advisory("hold-5"))
    error("advisory_closed", hub.reply, room, phone, "hold-2", "accept")
    hub.publish(room, run="shift-2")
    error("advisory_closed", hub.reply, room, phone, "hold-5", "accept")


def test_free_text_waits_for_the_lab_to_read_it(hub):
    room, a, b = room_with(hub, 2)
    hub.reply(room, a, "hold-2", text="hmm")
    assert hub.host_view(room)["round"]["texts"] == [{"label": "Phone 1", "text": "hmm", "rev": 1}]
    hub.read_text(room, "hold-2", "Phone 1", False, rev(hub, room), note=words("Outside allowed range 0-45 min"))
    assert room.round.decision is None
    assert hub.phone_view(room, a)["round"]["mine"]["status"] == "unclear"
    assert hub.phone_view(room, a)["round"]["mine"]["note"]["en"] == "Outside allowed range 0-45 min"
    assert hub.phone_view(room, b)["round"]["mine"] is None
    hub.reply(room, a, "hold-2", text="only 15 minutes")
    summary = words("Delay 15 min (start 09:01)")
    hub.read_text(room, "hold-2", "Phone 1", True, rev(hub, room), summary=summary, decision_kind="modify", minutes=15, start_clock="09:01")
    # Other phones receive the normalised decision only, never the words typed by Phone 1.
    assert room.round.decision["text"] is None
    assert room.round.decision["summary"] == summary
    other = hub.phone_view(room, b)["round"]["decision"]
    assert other["text"] is None and other["summary"] == summary and not other["yours"]
    assert "only 15 minutes" not in json.dumps(hub.phone_view(room, b))
    # Sender still sees their own reply in `mine` and the validated decision summary.
    own = hub.phone_view(room, a)["round"]
    assert own["mine"]["text"] == "only 15 minutes" and own["decision"]["summary"] == summary
    # A fresh phone joining after the decision never sees typed words either.
    _, c = hub.join(room.code, "latecomer")
    assert "only 15 minutes" not in json.dumps(hub.phone_view(room, c))
    error("reply_gone", hub.read_text, room, "hold-2", "Phone 1", True, 2)


def test_closing_a_room_blocks_joining_and_notifies_phones(hub, clock):
    room, phone = room_with(hub)
    hub.reply(room, phone, "hold-2", text="secret typed refusal")
    hub.read_text(room, "hold-2", "Phone 1", True, rev(hub, room), summary=words("Start as planned (08:46)"), decision_kind="reject")
    room.close(clock())
    assert hub.phone_view(room, phone)["closed"] is True
    error("room_gone", hub.join, room.code, "fresh-phone")


def test_free_text_queue_is_bounded(hub):
    room, *phones = room_with(hub, live.MAX_TEXTS + 1)
    for phone in phones[:-1]:
        hub.reply(room, phone, "hold-2", text="maybe")
    error("busy", hub.reply, room, phones[-1], "hold-2", text="maybe")
    hub.reply(room, phones[-1], "hold-2", "accept")


def test_text_is_cleaned_and_long_numbers_are_dropped():
    assert live.clean_text("<b>only</b> 15\nminutes\x00") == "b only b 15 minutes"
    assert live.clean_text("௧௫ நிமிடம் மட்டும்") == "௧௫ நிமிடம் மட்டும்"
    assert live.clean_text("केवल 15 मिनट") == "केवल 15 मिनट"
    assert live.clean_text("yes call 98765 43210") == "yes call"
    assert live.clean_text("yes +91-98765-43210 ok") == "yes ok"
    assert len(live.clean_text("a" * 500)) == live.MAX_TEXT_LEN


@pytest.mark.parametrize("text", ["yes \U0001f44e", "\U0001f6ab45", "\u221245", "45%", "yes\uff1f", "yes 09:30:00", "yes heat 3/4",
                                  "yes heat 3 & 4", "OT \U0001f44e ok", "yes call 98765 43210", "yes " + "please " * 20, "yes\u200b no"])
def test_a_reply_that_lost_something_is_asked_again_and_never_relayed(hub, text):
    room, phone = room_with(hub)
    assert hub.reply(room, phone, "hold-2", text=text).status == "unclear"
    assert hub.host_view(room)["round"]["texts"] == [] and room.round.decision is None
    assert hub.phone_view(room, phone)["round"]["mine"] == {"option": None, "text": "", "status": "unclear"}
    hub.reply(room, phone, "hold-2", text="  yes,  15 minutes ")
    assert hub.host_view(room)["round"]["texts"] == [{"label": "Phone 1", "text": "yes, 15 minutes", "rev": 2}]


def test_lab_screen_can_answer_and_then_phones_cannot(hub):
    room, phone = room_with(hub)
    hub.settle(room, "hold-2", "reject")
    assert hub.phone_view(room, phone)["round"]["decision"]["by"] == "lab"
    error("already_decided", hub.reply, room, phone, "hold-2", "accept")
    # A phone that was first keeps the decision.
    hub.publish(room, advisory=advisory("hold-5"))
    hub.reply(room, phone, "hold-5", "accept")
    assert hub.settle(room, "hold-5", "reject")["by"] == "phone"


def test_republishing_keeps_answers_but_a_new_shift_clears_them(hub):
    room, phone = room_with(hub)
    hub.reply(room, phone, "hold-2", "accept")
    hub.publish(room, advisory=advisory())
    assert room.round.decision
    hub.publish(room, run="shift-2", advisory=advisory())
    assert room.round.decision is None and not room.round.replies


@pytest.mark.parametrize("answer", ["accept", live.NO_REPLY])
def test_the_first_publication_sent_again_keeps_the_round_its_replies_and_clock(hub, clock, answer):
    # Astra recheck B8: the first alert of a new room arrives, its answer is lost, a phone answers,
    # then the lab sends the same message again. The phone's decision must stand.
    room = hub.create("lab")
    first = {"run": "k3a9.1", "state": {"phase": "alert", "clock": "08:42"}}
    hub.publish(room, advisory=advisory(), **first)
    _, phone = hub.join(room.code, "wifi")
    hub.reply(room, phone, "hold-2", answer)
    hub.publish(room, advisory=advisory(), **first)
    assert room.round.decision["by"] == "phone" and hub.phone_view(room, phone)["round"]["decision"]["yours"]
    assert hub.settle(room, "hold-2", "reject")["by"] == "phone"
    # A vote keeps its replies and its clock the same way.
    room = hub.create("lab")
    hub.publish(room, advisory=advisory(mode="vote"), run="k3a9.1")
    _, a = hub.join(room.code, "wifi")
    _, b = hub.join(room.code, "wifi")
    hub.reply(room, a, "hold-2", "accept")
    ends = room.round.ends_at
    clock.t += 5
    hub.publish(room, advisory=advisory(mode="vote"), run="k3a9.1")
    assert room.round.ends_at == ends and room.round.tally()["accept"] == 1


def test_a_typed_safety_reason_travels_with_the_decision(hub):
    # Astra recheck I2: the poll may bring the decision before the lab's own read returns.
    room, phone = room_with(hub)
    hub.reply(room, phone, "hold-2", text="The furnace cannot wait")
    n = rev(hub, room)
    hub.read_text(room, "hold-2", "Phone 1", True, n, summary=words("Start as planned (08:46)"), decision_kind="reject", reason="cannot_wait")
    seen = hub.host_view(room)["round"]["decision"]
    assert seen["reason"] == "cannot_wait" and seen["rev"] == n and seen["label"] == "Phone 1"
    room, _ = room_with(hub)
    assert hub.settle(room, "hold-2", None, decision_kind="reject", reason="cannot_wait")["reason"] == "cannot_wait"


NO_REPLY = words("No reply. Plan unchanged.")


def test_continuing_without_a_reply_and_a_tap_have_one_winner(hub):
    # The lab carries on first: the phone is told, and its late tap changes nothing.
    room, phone = room_with(hub)
    won = hub.settle(room, "hold-2", None, summary=NO_REPLY, decision_kind="noreply")
    assert won["by"] == "lab" and won["kind"] == "noreply"
    error("already_decided", hub.reply, room, phone, "hold-2", "accept")
    seen = hub.phone_view(room, phone)["round"]["decision"]
    assert seen["kind"] == "noreply" and seen["summary"] == NO_REPLY and not seen["yours"]
    # The phone tapped first: the lab's "no reply" returns the phone's decision, and that is what it applies.
    hub.publish(room, advisory=advisory("hold-5"))
    hub.reply(room, phone, "hold-5", "accept")
    won = hub.settle(room, "hold-5", None, summary=NO_REPLY, decision_kind="noreply")
    assert won["by"] == "phone" and won["option"] == "accept" and won.get("kind") is None
    assert hub.phone_view(room, phone)["round"]["decision"]["yours"]


def test_a_text_still_being_read_loses_to_continuing_without_a_reply(hub):
    room, phone = room_with(hub)
    hub.reply(room, phone, "hold-2", text="only 15 minutes")
    hub.settle(room, "hold-2", None, summary=NO_REPLY, decision_kind="noreply")
    # The lab finishes reading after it carried on: the reply is counted, the decision stays.
    decision = hub.read_text(room, "hold-2", "Phone 1", True, rev(hub, room), summary=words("Delay 15 min (start 09:01)"), decision_kind="modify", minutes=15)
    assert decision["by"] == "lab" and decision["kind"] == "noreply"
    assert hub.phone_view(room, phone)["round"]["decision"]["summary"] == NO_REPLY


def test_a_button_offered_after_an_unclear_text_reaches_only_its_sender(hub):
    room, a, b = room_with(hub, 2)
    hub.reply(room, a, "hold-2", text="10 nimisham kazhichu")
    offer = {"label": words("10 min after 08:46, so 08:56?"), "text": words("delay by 10 min")}
    hub.read_text(room, "hold-2", "Phone 1", False, rev(hub, room), note=words("From now, or from 08:46?"), offer=offer)
    assert room.round.decision is None
    mine = hub.phone_view(room, a)["round"]["mine"]
    assert mine["status"] == "unclear" and mine["offer"] == offer
    assert "08:56" not in json.dumps(hub.phone_view(room, b)) and "08:56" not in json.dumps(hub.host_view(room))
    # Tapping it sends its text like any typed reply; once understood the offer is gone.
    hub.reply(room, a, "hold-2", text=offer["text"]["en"])
    hub.read_text(room, "hold-2", "Phone 1", True, rev(hub, room), summary=words("Delay 10 min (start 08:56)"), decision_kind="modify", minutes=10, start_clock="08:56")
    mine = hub.phone_view(room, a)["round"]["mine"]
    assert "offer" not in mine and room.round.decision["minutes"] == 10


def test_sending_the_same_unanswered_warning_again_keeps_its_vote_clock(hub, clock):
    room, phone = room_with(hub, mode="vote", vote_s=20)
    room.tick(clock())
    clock.t += 5
    hub.publish(room, advisory=advisory(mode="vote", vote_s=20))
    assert hub.host_view(room)["round"]["seconds_left"] == 15
    # Asking for a different way to answer it starts the round again.
    hub.publish(room, advisory=advisory(mode="first"))
    assert room.round.mode == "first" and room.round.ends_at is None
    # A vote nobody joined falls back to "first"; sending it again does not restart the vote.
    hub.publish(room, advisory=advisory("hold-7", mode="vote", vote_s=20))
    room.tick(clock())
    clock.t += 21
    room.tick(clock())
    assert room.round.no_votes and room.round.mode == "first"
    hub.publish(room, advisory=advisory("hold-7", mode="vote", vote_s=20))
    assert room.round.no_votes and room.round.mode == "first"


def test_a_stale_read_never_touches_the_reply_that_replaced_it(hub):
    # Astra review: "after 10 minutes" is read as unclear, the lab's acknowledgement is lost,
    # the phone sends "no", and the lab replays its first read.
    room, phone = room_with(hub)
    hub.reply(room, phone, "hold-2", text="after 10 minutes")
    first = hub.host_view(room)["round"]["texts"][0]["rev"]
    offer = {"label": words("10 min after 08:46, so 08:56?"), "text": words("delay by 10 min")}
    hub.read_text(room, "hold-2", "Phone 1", False, note=words("From now?"), offer=offer, rev=first)
    hub.reply(room, phone, "hold-2", text="no")
    (pending,) = hub.host_view(room)["round"]["texts"]
    assert pending["text"] == "no" and pending["rev"] > first
    error("reply_gone", hub.read_text, room, "hold-2", "Phone 1", False, note=words("From now?"), offer=offer, rev=first)
    mine = hub.phone_view(room, phone)["round"]["mine"]
    assert mine["status"] == "reading" and "offer" not in mine
    hub.read_text(room, "hold-2", "Phone 1", True, summary=words("Start as planned (08:46)"), decision_kind="reject", rev=pending["rev"])
    assert room.round.decision["kind"] == "reject"


@pytest.mark.parametrize("dt, winner", [(4.9, "lab"), (5.0, "vote"), (5.1, "vote")])
def test_the_lab_cannot_replace_a_vote_that_has_ended(hub, clock, dt, winner):
    room, a, b = room_with(hub, 2, mode="vote", vote_s=5)
    room.tick(clock())
    hub.reply(room, a, "hold-2", "accept")
    clock.t += dt
    decision = hub.settle(room, "hold-2", None, summary=NO_REPLY, decision_kind="noreply")
    assert decision["by"] == winner
    room.tick(clock())
    assert room.round.decision["by"] == winner


def test_a_vote_nobody_joined_still_lets_the_lab_carry_on(hub, clock):
    room, phone = room_with(hub, mode="vote", vote_s=5)
    room.tick(clock())
    clock.t += 5.1
    decision = hub.settle(room, "hold-2", None, summary=NO_REPLY, decision_kind="noreply")
    assert room.round.no_votes and decision["by"] == "lab" and decision["kind"] == "noreply"


def test_a_phone_can_carry_on_without_a_reply_but_not_in_a_vote(hub):
    room, a, b = room_with(hub, 2)
    hub.reply(room, a, "hold-2", live.NO_REPLY)
    d = hub.host_view(room)["round"]["decision"]
    assert d["by"] == "phone" and d["kind"] == "noreply" and d["option"] is None and d["label"] == "Phone 1"
    error("already_decided", hub.reply, room, b, "hold-2", "accept")
    assert hub.settle(room, "hold-2", "accept")["kind"] == "noreply"
    room2, c = room_with(hub, 1, id="hold-5", mode="vote")
    error("vote_needs_option", hub.reply, room2, c, "hold-5", live.NO_REPLY)


# ---------- votes ----------

def test_vote_counts_down_only_once_somebody_is_there(hub, clock):
    room = hub.create("lab")
    hub.publish(room, advisory=advisory(mode="vote", vote_s=20))
    clock.t += 30
    hub.host(room.code, room.host_token)
    room.tick(clock())
    assert room.round.ends_at is None and room.round.decision is None
    hub.join(room.code, "wifi")
    assert hub.host_view(room)["round"]["seconds_left"] == 20


def test_vote_majority_wins_at_the_deadline(hub, clock):
    room, *p = room_with(hub, 4, mode="vote")
    for phone, option in zip(p, ("reject", "accept", "accept")):
        hub.reply(room, phone, "hold-2", option)
    assert room.round.decision is None
    clock.t += 20
    room.tick(clock())
    assert room.round.decision == {"by": "vote", "option": "accept", "text": None, "label": None, "tie": False, "phone": None}


def test_vote_ends_early_when_everyone_present_has_voted(hub):
    room, a, b = room_with(hub, 2, mode="vote")
    hub.reply(room, a, "hold-2", "accept")
    assert room.round.decision is None
    hub.reply(room, b, "hold-2", "accept")
    assert room.round.decision["option"] == "accept"


def test_vote_tie_goes_to_the_reply_that_got_there_first(hub, clock):
    room, *p = room_with(hub, 5, mode="vote")
    # accept leads 1-0, reject reaches 2 first, accept draws level later.
    for phone, option in zip(p, ("accept", "reject", "reject", "accept")):
        hub.reply(room, phone, "hold-2", option)
    clock.t += 20
    room.tick(clock())
    assert room.round.decision["option"] == "reject" and room.round.decision["tie"]


def test_vote_without_votes_falls_back_to_first_reply(hub, clock):
    room, phone = room_with(hub, mode="vote")
    clock.t += 20
    hub.phone(room.code, phone.token)
    room.tick(clock())
    assert room.round.no_votes and room.round.mode == "first" and room.round.decision is None
    hub.reply(room, phone, "hold-2", "modify")
    assert room.round.decision["option"] == "modify"


def test_vote_takes_buttons_only(hub):
    room, phone = room_with(hub, mode="vote")
    error("vote_needs_option", hub.reply, room, phone, "hold-2", text="yes")


# ---------- rate limits ----------

def test_rate_limits_recover_and_the_table_is_bounded(hub, clock):
    for _ in range(12):
        hub.create("busy")
    slow = error("slow_down", hub.create, "busy")
    assert slow.status == 429 and slow.retry_after >= 1
    hub.create("someone-else")
    clock.t += 11
    hub.create("busy")
    for i in range(3000):
        hub.limits.take("join", f"k{i}", 5, 1)
    assert len(hub.limits.buckets) <= hub.limits.max_keys


def test_guessing_codes_is_cut_off(hub):
    codes = [error_code(hub, "AAAA" + c) for c in live.ALPHABET[:12]]
    assert codes[:10] == ["room_gone"] * 10 and codes[10:] == ["slow_down"] * 2


def error_code(hub, code):
    with pytest.raises(LiveError) as caught:
        hub.join(code, "guesser")
    return caught.value.code


# ---------- waiting ----------

def test_waiters_wake_on_change_and_never_exceed_the_cap():
    async def run():
        hub = Hub()
        room = hub.create("lab")
        phones = [hub.join(room.code, "wifi")[1] for _ in range(20)]
        limit = live.MAX_WAITERS - live.HOST_RESERVED
        polls = [asyncio.create_task(hub.wait(room, room.v_phone, "phone", p, hold=5)) for p in phones]
        await asyncio.sleep(0.05)
        assert hub.waiters == limit
        assert sum(p.done() and p.result() is False for p in polls) == 20 - limit
        host = asyncio.create_task(hub.wait(room, room.v_host, "host", hold=5))
        await asyncio.sleep(0.02)
        assert not host.done()              # the lab still gets a slot
        started = time.monotonic()
        hub.publish(room, advisory=advisory())
        assert all(r is not None for r in await asyncio.gather(*polls, host))
        assert time.monotonic() - started < 0.2
        assert hub.waiters == 0 and room.host_waiting == 0
    asyncio.run(run())


def test_wait_returns_when_the_hold_ends_or_the_client_leaves(monkeypatch):
    monkeypatch.setattr(live, "TICK_S", 0.02)

    async def left():
        return True

    async def run():
        hub = Hub()
        room = hub.create("lab")
        phone = hub.join(room.code, "wifi")[1]
        assert await asyncio.wait_for(hub.wait(room, room.v_phone, "phone", phone, hold=0.1), 1)
        assert await asyncio.wait_for(hub.wait(room, room.v_phone, "phone", phone, gone=left, hold=30), 1)
        assert phone.waiting == 0 and hub.waiters == 0
    asyncio.run(run())


def test_a_vote_ends_on_time_while_only_polls_are_waiting():
    async def run():
        hub = Hub()
        room = hub.create("lab")
        a, b = (hub.join(room.code, "wifi")[1] for _ in range(2))
        hub.publish(room, advisory=advisory(mode="vote", vote_s=0.3))
        hub.reply(room, a, "hold-2", "accept")
        started = time.monotonic()
        while not room.round.decision:
            await hub.wait(room, room.v_phone, "phone", b, hold=5)
        assert 0.1 < time.monotonic() - started < 0.6
    asyncio.run(run())


# ---------- HTTP ----------

def http(test):
    """Run an async test against a small app that carries only this router."""
    def run():
        async def inner():
            app = FastAPI()
            app.include_router(routes.router, prefix="/api")
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as c:
                await test(c, app)
        asyncio.run(inner())
    run.__name__ = test.__name__
    return run


LAB = {routes.PROTOCOL_HEADER: str(live.PROTOCOL)}


def host_of(room):
    return {routes.HOST_HEADER: room["host_token"], **LAB}


async def open_room(c):
    return (await c.post("/api/live/rooms", headers=LAB)).json()


@http
async def test_full_story_over_http(c, app):
    room = await open_room(c)
    base, host = f"/api/live/rooms/{room['code']}", host_of(room)
    assert room["path"] == f"/phone/{room['code']}"
    joined = (await c.post(f"{base}/join")).json()
    phone = {routes.PHONE_HEADER: joined["phone_token"]}
    waiting = asyncio.create_task(c.get(f"{base}/phone", params={"since": joined["v"]}, headers=phone))
    await asyncio.sleep(0.05)
    assert not waiting.done()
    r = await c.post(f"{base}/publish", headers=host, json={"run": "r1", "seq": 1, "state": {"phase": "alert", "clock": "08:42"}, "advisory": advisory()})
    assert r.status_code == 200 and r.json()["present"] == 1
    seen = (await waiting).json()
    assert seen["round"]["advisory"]["id"] == "hold-2" and seen["state"]["phase"] == "alert"
    lab = asyncio.create_task(c.get(f"{base}/host", params={"since": r.json()["v"]}, headers=host))
    await asyncio.sleep(0.05)
    started = time.monotonic()
    sent = await c.post(f"{base}/reply", headers=phone, json={"advisory_id": "hold-2", "option": "accept"})
    assert sent.json()["round"]["decision"]["yours"]
    assert (await lab).json()["round"]["decision"]["option"] == "accept"
    assert time.monotonic() - started < 0.5
    # The next warning carries its reason and safety line; the lab carries on without a reply.
    nxt = {**advisory("hold-5"), "why": words("Most of it is the lower price after 10:00."), "safety": words("Only if hot, tapped and cleared.")}
    assert (await c.post(f"{base}/publish", headers=host, json={"run": "r1", "seq": 2, "advisory": nxt})).status_code == 200
    r = await c.post(f"{base}/settle", headers=host, json={"advisory_id": "hold-5", "option": None, "decision_kind": "noreply", "summary": words("No reply. Plan unchanged.")})
    assert r.json()["round"]["decision"]["kind"] == "noreply"
    seen = (await c.get(f"{base}/phone", params={"hold": 0}, headers=phone)).json()["round"]
    assert seen["advisory"]["safety"]["en"].startswith("Only if") and seen["decision"]["summary"]["ta"] == "No reply. Plan unchanged."
    outcome = {"none": {"heats": 12, "kwh": 100, "rs": 1000}, "act": {"heats": 12, "kwh": 90, "rs": 900},
               "credited": True, "quiet": None, "checks": [{"id": "production", "ok": True}]}
    await c.post(f"{base}/publish", headers=host, json={"run": "r1", "seq": 3, "outcome": outcome})
    final = (await c.get(f"{base}/phone", params={"hold": 0}, headers=phone)).json()
    assert final["outcome"]["act"]["kwh"] == 90
    await c.post(f"{base}/close", headers=host)
    assert (await c.get(f"{base}/phone", headers=phone)).json()["closed"]
    assert (await c.post(f"{base}/join")).status_code == 404


@http
async def test_host_routes_refuse_phones_and_strangers(c, app):
    room = await open_room(c)
    base = f"/api/live/rooms/{room['code']}"
    token = (await c.post(f"{base}/join")).json()["phone_token"]
    for headers in ({}, {routes.HOST_HEADER: token}, {routes.PHONE_HEADER: token}):
        for method, path in (("GET", "host"), ("POST", "publish"), ("POST", "settle"), ("POST", "read"), ("POST", "close")):
            r = await c.request(method, f"{base}/{path}", headers=headers, json={} if method == "POST" else None)
            assert r.status_code == 403 and r.json()["error"] == "not_host"
    assert (await c.get(f"{base}/phone", headers={routes.PHONE_HEADER: room["host_token"]})).status_code == 403


@http
async def test_a_publication_that_arrives_late_changes_nothing(c, app):
    room = await open_room(c)
    base, host = f"/api/live/rooms/{room['code']}", host_of(room)
    phones = [{routes.PHONE_HEADER: (await c.post(f"{base}/join")).json()["phone_token"]} for _ in range(2)]
    first = {"run": "r1", "seq": 1, "state": {"phase": "alert", "clock": "08:42"}, "advisory": advisory("hold-2")}
    second = {"run": "r1", "seq": 2, "state": {"phase": "alert", "clock": "11:10"}, "advisory": advisory("hold-5")}
    assert (await c.post(f"{base}/publish", headers=host, json=first)).json()["seq"] == 1
    await c.post(f"{base}/settle", headers=host, json={"advisory_id": "hold-2", "option": "reject"})
    await c.post(f"{base}/publish", headers=host, json=second)
    assert (await c.post(f"{base}/reply", headers=phones[0], json={"advisory_id": "hold-5", "option": "accept"})).status_code == 200
    # The first copy of the first warning arrives only now, then the second is sent again after a reconnect.
    for late in (first, second):
        seen = (await c.post(f"{base}/publish", headers=host, json=late)).json()
        assert seen["seq"] == 2 and seen["round"]["id"] == "hold-5" and seen["round"]["decision"]["option"] == "accept"
    assert (await c.post(f"{base}/reply", headers=phones[1], json={"advisory_id": "hold-5", "option": "reject"})).status_code == 409


@http
async def test_an_unused_room_closes_only_while_nobody_joined(c, app):
    room = await open_room(c)
    base, host = f"/api/live/rooms/{room['code']}", host_of(room)
    joined = (await c.post(f"{base}/join")).json()
    kept = (await c.post(f"{base}/close", params={"unused": 1}, headers=host)).json()
    assert kept["closed"] is False and kept["joined"] == 1
    assert (await c.get(f"{base}/phone", params={"hold": 0}, headers={routes.PHONE_HEADER: joined["phone_token"]})).json()["closed"] is False
    empty = await open_room(c)
    base, host = f"/api/live/rooms/{empty['code']}", host_of(empty)
    for _ in range(2):      # asking again after a lost answer is safe
        assert (await c.post(f"{base}/close", params={"unused": 1}, headers=host)).json()["closed"] is True
    assert (await c.post(f"{base}/join")).status_code == 404


@http
async def test_bad_and_oversized_messages(c, app):
    room = await open_room(c)
    base, host = f"/api/live/rooms/{room['code']}", host_of(room)

    async def chunks():
        for _ in range(5):
            yield b"x" * 5000
    r = await c.post(f"{base}/publish", headers=host, content=chunks())
    assert r.status_code == 413 and r.json()["error"] == "too_large"
    twins = {**advisory(), "options": [{"id": "a", "label": words("a")}] * 2}
    for bad in (b"{", b"[]", b'{"nope":1}', json.dumps({"advisory": twins}).encode(),
                b'{"advisory":{"id":"x"}}', b'{"state":{"phase":"<b>"}}', b"\xff\xfe", b"[" * 9000):
        assert (await c.post(f"{base}/publish", headers=host, content=bad)).status_code == 422
    phone = {routes.PHONE_HEADER: (await c.post(f"{base}/join")).json()["phone_token"]}
    for bad in ({"advisory_id": "a"}, {"advisory_id": "a", "option": "x", "text": "y"}, {"advisory_id": "a", "text": "y" * 201}):
        assert (await c.post(f"{base}/reply", headers=phone, json=bad)).status_code == 422
    # The lab may not invent a decision kind, and an offered button is short and complete.
    for path, bad in (("settle", {"advisory_id": "a", "decision_kind": "launch"}),
                      ("read", {"advisory_id": "a", "label": "Phone 1", "understood": False, "offer": {"label": words("x" * 61), "text": words("y")}}),
                      ("read", {"advisory_id": "a", "label": "Phone 1", "understood": False, "offer": {"label": words("x")}})):
        assert (await c.post(f"{base}/{path}", headers=host, json=bad)).status_code == 422
    # Every publication names its run, and every read names the typed attempt it read.
    for bad in ({"seq": 1}, {"run": "r1"}, {"run": "r1", "seq": 0}):
        assert (await c.post(f"{base}/publish", headers=host, json={**bad, "state": {"phase": "waiting"}})).status_code == 422
    assert (await c.post(f"{base}/read", headers=host, json={"advisory_id": "a", "label": "Phone 1", "understood": False})).status_code == 422


@http
async def test_a_lab_screen_without_the_decision_protocol_gets_no_room(c, app):
    # Astra recheck I12: a tab left open across a release must not take answers it cannot apply.
    for headers in ({}, {routes.PROTOCOL_HEADER: "1"}):
        r = await c.post("/api/live/rooms", headers=headers)
        assert r.status_code == 403 and r.json()["error"] == "old_screen"
    room = await open_room(c)
    base, old = f"/api/live/rooms/{room['code']}", {routes.HOST_HEADER: room["host_token"]}
    for method, path in (("GET", "host"), ("POST", "publish"), ("POST", "settle"), ("POST", "read"), ("POST", "close")):
        r = await c.request(method, f"{base}/{path}", headers=old, json={} if method == "POST" else None)
        assert r.status_code == 403 and r.json()["error"] == "old_screen"
    assert (await c.get(f"{base}/host", params={"hold": 0}, headers=host_of(room))).status_code == 200


@http
async def test_restart_sends_everyone_a_clear_answer(c, app):
    room = await open_room(c)
    base = f"/api/live/rooms/{room['code']}"
    phone = {routes.PHONE_HEADER: (await c.post(f"{base}/join")).json()["phone_token"]}
    app.state.live_hub = None               # a new process knows no rooms
    for r in (await c.get(f"{base}/phone", headers=phone), await c.get(f"{base}/host", headers=host_of(room))):
        assert r.status_code == 404 and r.json()["error"] == "room_gone"


def test_forwarded_address_is_trusted_only_on_cloud_run(monkeypatch):
    from starlette.requests import Request
    request = Request({"type": "http", "headers": [(b"x-forwarded-for", b"6.6.6.6, 49.1.2.3")], "client": ("10.0.0.1", 1)})
    monkeypatch.delenv("K_SERVICE", raising=False)
    assert routes.client(request) == "10.0.0.1"
    monkeypatch.setenv("K_SERVICE", "urjalens")
    assert routes.client(request) == "49.1.2.3"


def test_registered_in_the_app_and_free_of_the_request_lock(client):
    app = client.app

    async def lock():
        await app.state.request_lock.acquire()

    async def unlock():
        app.state.request_lock.release()
    client.portal.call(lock)
    try:
        r = client.post("/api/live/rooms", headers=LAB)
        assert r.status_code == 201
        code = r.json()["code"]
        assert client.post(f"/api/live/rooms/{code}/join").status_code == 200
    finally:
        client.portal.call(unlock)
