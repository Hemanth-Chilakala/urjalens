/**
 * The phone in the judge's hand: join, wait, warning, reply, result.
 * Plain DOM instead of React, so an old phone on slow 4G downloads a few kB
 * and not the dashboard. All text goes through textContent.
 */
import {
  LiveError,
  backoffMs,
  call,
  sleep,
  type Lang,
  type LiveOutcome,
  type PhoneView,
} from "./protocol.ts";
import { alertParts } from "./alert.ts";
import { Seats, sendReply, takesView, type Ticket } from "./seat.ts";
import { speak, voiceFor } from "./speech.ts";
import { STRINGS, type Key } from "./strings.ts";
import { QUIET_WORDS, mostlyTiming, silentResult, verdict } from "./verdict.ts";
import "./phone.css";

type Child = Node | string | null | false | undefined;
type Attrs = Record<string, unknown>;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode: a reload then joins as a new phone.
  }
};

const LANG_KEY = "urjalens-phone-lang";
const SEAT_KEY = "urjalens-phone-seat";
const LANG_NAMES: [Lang, string, string][] = [["ta", "தமிழ்", "Tamil"], ["en", "English", "English"], ["hi", "हिन्दी", "Hindi"]];

function firstLang(): Lang {
  const saved = read(LANG_KEY);
  if (saved === "ta" || saved === "en" || saved === "hi") return saved;
  for (const l of navigator.languages ?? [navigator.language]) {
    const two = l.slice(0, 2).toLowerCase();
    if (two === "ta" || two === "hi" || two === "en") return two;
  }
  return "en";
}

const grp = (v: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(v));
const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);

type Screen = "enter" | "invite" | "wait" | "alert" | "sent" | "result" | "closed";

class Phone {
  private lang = firstLang();
  private code = cleanCode(decodeURIComponent(location.pathname.split("/")[2] ?? ""));
  private token = "";
  private view: PhoneView | null = null;
  private viewAt = 0;
  private ended = false;
  private busy: string | null = null;
  private error: Key | null = null;
  private slow = false;
  private speaking = false;
  private typing = false;
  private draft = "";
  private audio: AudioContext | null = null;
  private lastAlert = "";
  private key = "";
  private poll: AbortController | null = null;
  private wake: (() => void) | null = null;
  /** A new seat on every join and every end: a request sent from an earlier seat changes nothing. */
  private seats = new Seats();
  private seat: Ticket = this.seats.next();

  private main = h("main", { id: "main" });
  private notice = h("p", { class: "ph-notice", role: "status" });
  private langs = h("div", { class: "ph-langs", role: "group", "aria-label": "Language" });
  private foot = h("footer", { class: "ph-foot" });
  private tagline = h("span", { class: "ph-tagline" });

  constructor(root: HTMLElement) {
    document.documentElement.classList.add("ph");
    root.replaceChildren(); // the loading splash from index.html
    const logo = h("img", { src: "/lens.svg", alt: "", width: 30, height: 30 });
    root.append(
      h("header", { class: "ph-head" }, logo, h("div", { class: "ph-brand" }, h("strong", {}, "UrjaLens"), this.tagline), this.langs),
      this.notice,
      this.main,
      this.foot,
    );
    setInterval(() => this.tick(), 250);
    if ("speechSynthesis" in window)
      speechSynthesis.addEventListener?.("voiceschanged", () => this.render(true));
    // A phone that wakes up should not wait for a stale request or a long backoff.
    const refresh = () => {
      if (document.visibilityState !== "visible" || !this.token) return;
      this.poll?.abort();
      this.wake?.();
      void this.keepAwake();
    };
    document.addEventListener("visibilitychange", refresh);
    addEventListener("online", refresh);
    // Say so at once: the open request would only time out after 30 seconds.
    addEventListener("offline", () => this.token && this.setSlow(true));
    addEventListener("pagehide", () => window.speechSynthesis?.cancel());
    // The same phone reopening the same room keeps its seat and its reply.
    const seat = (read(SEAT_KEY) ?? "").split(" ");
    if (this.code && seat[0] === this.code && seat[1]) void this.join(seat[1]);
    this.render();
  }

  private t(k: Key) {
    return STRINGS[this.lang][k];
  }

  private screen(): Screen {
    if (this.ended) return "closed";
    if (!this.view) return this.code.length === 5 ? "invite" : "enter";
    const { round, outcome } = this.view;
    if (outcome) return "result";
    if (!round) return "wait";
    if (round.decision || (round.mine && round.mine.status !== "unclear")) return "sent";
    return "alert";
  }

  /* ---------- connection ---------- */

  private async join(token = "") {
    const seat = (this.seat = this.seats.next());
    const code = this.code;
    this.busy = "join";
    this.error = null;
    this.ended = false;
    this.render(true);
    try {
      const v = await call<PhoneView & { phone_token: string }>(`rooms/${code}/join`, {
        method: "POST",
        headers: token ? { "X-Live-Phone": token } : {},
      });
      if (seat.stale()) return;
      this.token = v.phone_token;
      write(SEAT_KEY, `${this.code} ${this.token}`);
      history.replaceState(null, "", `/phone/${this.code}`);
      this.busy = null;
      this.accept(v);
      void this.follow();
    } catch (e) {
      if (seat.stale()) return;
      const status = e instanceof LiveError ? e.status : 0;
      this.busy = null;
      if (token && status === 404) write(SEAT_KEY, null);
      this.error = status === 404 ? "badCode" : status === 409 ? "full" : status === 429 ? "slow" : "offline";
      this.render(true);
    }
  }

  private accept(v: PhoneView) {
    if (!takesView(this.code, this.view, v)) return;
    this.view = v;
    this.viewAt = performance.now();
    if (v.closed) this.end();
    const id = !v.closed && this.screen() === "alert" ? v.round!.advisory.id : "";
    if (id && id !== this.lastAlert) {
      this.lastAlert = id;
      this.typing = false;
      this.draft = "";
      this.error = null;
      this.signal();
    }
    this.render();
  }

  private end() {
    this.seat = this.seats.next();
    this.busy = null;
    this.ended = true;
    this.view = null;
    this.token = "";
    this.code = "";
    this.error = null;
    write(SEAT_KEY, null);
    this.poll?.abort();
  }

  private async follow() {
    const { token, code } = this;
    let failures = 0;
    while (this.token === token && this.view) {
      this.poll = new AbortController();
      try {
        // After a dropped connection, ask for an answer at once so the notice can go away.
        const v = await call<PhoneView>(`rooms/${code}/phone?${this.slow ? "hold=0" : `since=${this.view.v}`}`, {
          headers: { "X-Live-Phone": token },
          signal: this.poll.signal,
          timeoutMs: 30_000,
        });
        failures = 0;
        this.setSlow(false);
        if (this.token !== token) return;
        this.accept(v);
        // A short breath lets a burst of votes arrive as one update.
        await sleep(v.poll_after_ms || 250);
      } catch (e) {
        if (this.token !== token) return;
        const status = e instanceof LiveError ? e.status : 0;
        if (status === 404 || status === 403) {
          this.end();
          return this.render(true);
        }
        if (this.poll.signal.aborted) continue;
        failures++;
        if (failures > 1 || !navigator.onLine) this.setSlow(true);
        await Promise.race([
          sleep(Math.max(backoffMs(failures), e instanceof LiveError ? e.retryAfterMs : 0)),
          new Promise<void>((r) => (this.wake = r)),
        ]);
      }
    }
  }

  private setSlow(on: boolean) {
    if (this.slow === on) return;
    this.slow = on;
    this.renderNotice();
  }

  /**
   * Safe to repeat: the server keeps one reply per phone and warning. The reply belongs to the room
   * and seat it was tapped in: once the room ends or the phone joins again, its late answer, error
   * or retry changes nothing, and it is never sent to another room.
   */
  private async reply(answer: { option: string } | { text: string }, busy = "option" in answer ? answer.option : "text") {
    const round = this.view?.round;
    if (!round || this.busy) return;
    const seat = this.seat;
    this.busy = busy;
    this.error = null;
    window.speechSynthesis?.cancel();
    this.render(true);
    const sent = await sendReply(seat, { code: this.code, token: this.token }, { advisory_id: round.advisory.id, ...answer });
    if (!sent.ok && sent.error === "stale") return;
    this.busy = null;
    if (sent.ok) {
      navigator.vibrate?.(40);
      if ("text" in answer) this.draft = "";
      // A poll may already have brought something newer; either way draw the newest view with the controls enabled.
      this.accept(sent.view);
    } else if (sent.error === "failed") this.error = "sendFailed";
    this.render(true);
  }

  /* ---------- attention ---------- */

  /** Called inside the tap on "Join", the only moment a browser allows sound. */
  private unlock() {
    try {
      this.audio ??= new AudioContext();
      void this.audio.resume();
    } catch {
      // No Web Audio: vibration and the page itself still show the warning.
    }
    void this.keepAwake();
  }

  private async keepAwake() {
    try {
      await navigator.wakeLock?.request("screen");
    } catch {
      // Low battery or unsupported: nothing depends on it.
    }
  }

  private signal() {
    try {
      // After a reload nobody has tapped yet, and the browser logs an error.
      if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.([220, 90, 220, 90, 320]);
    } catch {
      // Not allowed before the first tap.
    }
    const a = this.audio;
    if (!a || a.state !== "running") return;
    [880, 1175, 880, 1175].forEach((f, i) => {
      const at = a.currentTime + i * 0.2;
      const osc = a.createOscillator();
      const gain = a.createGain();
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
      osc.connect(gain).connect(a.destination);
      osc.start(at);
      osc.stop(at + 0.19);
    });
  }

  /* ---------- drawing ---------- */

  private seconds() {
    const left = this.view?.round?.seconds_left;
    return left == null ? null : Math.max(0, Math.ceil(left - (performance.now() - this.viewAt) / 1000));
  }

  private tick() {
    const s = this.seconds();
    const el = document.getElementById("ph-seconds");
    if (el && s !== null && el.textContent !== String(s)) el.textContent = String(s);
  }

  private renderNotice() {
    const text = this.slow ? this.t("reconnecting") : this.view?.lab_away ? this.t("labAway") : "";
    if (this.notice.textContent !== text) this.notice.textContent = text;
    this.notice.hidden = !text;
  }

  private render(force = false) {
    const screen = this.screen();
    const { round, outcome, state } = this.view ?? {};
    this.renderNotice();
    const key = JSON.stringify([screen, this.lang, this.code, state, outcome, this.busy, round && { ...round, seconds_left: round.seconds_left !== null }]);
    if (!force && key === this.key) return;
    const before = this.main.dataset.screen + (this.main.dataset.round ?? "");
    this.key = key;
    document.documentElement.lang = this.lang;
    document.title = screen === "alert" ? `⚠ ${this.t("alert")} · UrjaLens` : "UrjaLens";
    this.tagline.textContent = this.view?.you ? this.t("phone").replace("#", this.view.you.replace(/\D/g, "")) : "";
    this.foot.textContent = this.t("footer");
    this.langs.replaceChildren(
      ...LANG_NAMES.map(([id, name, english]) =>
        h("button", { type: "button", lang: id, "aria-pressed": String(id === this.lang), "aria-label": `${name} (${english})`, onclick: () => this.setLang(id) }, name),
      ),
    );
    const focused = (document.activeElement as HTMLElement | null)?.id;
    this.main.dataset.screen = screen;
    this.main.dataset.round = round?.advisory.id ?? "";
    this.main.replaceChildren(...(this[screen]().filter(Boolean) as Node[]));
    const after = screen + (round?.advisory.id ?? "");
    const heading = this.main.querySelector<HTMLElement>("h1");
    if (before !== after && before !== "undefined") {
      scrollTo(0, 0);
      heading?.focus({ preventScroll: true });
    } else if (focused) {
      document.getElementById(focused)?.focus({ preventScroll: true });
    }
  }

  private setLang(l: Lang) {
    this.lang = l;
    this.speaking = false;
    window.speechSynthesis?.cancel();
    write(LANG_KEY, l);
    this.render(true);
    this.langs.querySelector<HTMLElement>(`[lang=${l}]`)?.focus();
  }

  private title(text: string) {
    return h("h1", { tabindex: -1 }, text);
  }

  private problem() {
    return this.error && h("p", { class: "ph-error", role: "alert" }, this.t(this.error));
  }

  private codeForm() {
    const input = h("input", {
      id: "ph-code", name: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false",
      maxlength: 8, "aria-label": this.t("code"), placeholder: "• • • • •", enterkeyhint: "go",
      oninput: () => {
        input.value = cleanCode(input.value);
        go.disabled = input.value.length !== 5;
      },
    });
    const go = h("button", { class: "ph-main", disabled: true }, this.busy ? this.t("joining") : this.t("join"));
    return h("form", {
      class: "ph-codeform",
      onsubmit: (e: Event) => {
        e.preventDefault();
        this.unlock();
        this.code = cleanCode(input.value);
        if (this.code.length === 5) void this.join();
      },
    }, input, go);
  }

  private enter(): Child[] {
    return [this.title(this.t("enterTitle")), h("p", { class: "ph-lead" }, this.t("enterBody")), this.problem(), this.codeForm()];
  }

  private closed(): Child[] {
    return [h("div", { class: "ph-icon", "aria-hidden": "true" }, "×"), this.title(this.t("closedTitle")), h("p", { class: "ph-lead" }, this.t("closedBody")), this.problem(), this.codeForm()];
  }

  private invite(): Child[] {
    return [
      h("img", { class: "ph-hero", src: "/lens.svg", alt: "", width: 84, height: 84 }),
      this.title(this.t("invite")),
      h("p", { class: "ph-lead" }, this.t("inviteBody")),
      h("p", { class: "ph-room" }, `${this.t("room")} `, h("b", {}, this.code)),
      this.problem(),
      h("div", { class: "ph-dock" },
        h("button", {
          id: "ph-join", class: "ph-main", disabled: !!this.busy,
          onclick: () => {
            this.unlock();
            void this.join();
          },
        }, this.busy ? this.t("joining") : this.t("join")),
        this.error && h("button", {
          class: "ph-link",
          onclick: () => {
            this.code = "";
            this.error = null;
            this.render(true);
          },
        }, this.t("otherCode")),
      ),
    ];
  }

  private wait(): Child[] {
    const { state } = this.view!;
    const running = state.phase !== "waiting" && state.phase !== "result";
    return [
      h("div", { class: "ph-pulse", "aria-hidden": "true" }, h("img", { src: "/lens.svg", alt: "", width: 84, height: 84 })),
      this.title(this.t(running ? "runTitle" : "waitTitle")),
      h("p", { class: "ph-lead" }, this.t(running ? "runBody" : "waitBody")),
      h("p", { class: "ph-room" }, `${this.t("room")} `, h("b", {}, this.code)),
    ];
  }

  private listen(text: string) {
    if (!voiceFor(this.lang)) return null;
    return h("button", {
      id: "ph-listen", class: "ph-listen", type: "button", "aria-pressed": String(this.speaking),
      onclick: () => {
        if (this.speaking) {
          speechSynthesis.cancel();
          this.speaking = false;
        } else {
          this.speaking = true;
          speak(text, this.lang, () => {
            this.speaking = false;
            this.render(true);
          });
        }
        this.render(true);
      },
    }, h("span", { "aria-hidden": "true" }, this.speaking ? "■" : "▶"), this.t(this.speaking ? "stop" : "listen"));
  }

  private countdown() {
    const s = this.seconds();
    return s === null ? null : h("p", { class: "ph-count" }, h("b", { id: "ph-seconds" }, String(s)), ` ${this.t("secondsLeft")}`);
  }

  /** Question first: what to decide, by when, and when waiting is safe, then the replies. Only the long text folds. */
  private alert(): Child[] {
    const round = this.view!.round!;
    const a = round.advisory;
    const l = this.lang;
    const vote = round.mode === "vote";
    const { safety, pour, due, why, more, spoken } = alertParts(a, l);
    const unclear = round.mine?.status === "unclear" ? round.mine : null;
    const offer = unclear?.offer;
    return [
      h("div", { class: "ph-flag" }, h("span", {}, h("i", { "aria-hidden": "true" }, "!"), ` ${this.t("alert")} · `, h("time", {}, a.clock)),
        this.listen(spoken)),
      this.title(a.title[l]),
      h("h2", { class: "ph-ask" }, a.ask[l]),
      h("p", { class: "ph-due" }, due),
      pour && h("p", { class: "ph-pour" }, pour),
      safety && h("p", { class: "ph-safe" }, safety),
      round.no_votes && h("p", { class: "ph-hint" }, this.t("noVotes")),
      unclear && h("p", { class: "ph-error", role: "alert" }, unclear.note?.[l] ?? this.t("unclear")),
      this.problem(),
      h("div", { class: "ph-dock tight" },
        vote && h("div", { class: "ph-vote" }, h("strong", {}, this.t("vote")), this.countdown()),
        offer && h("button", {
          id: "ph-offer", class: "ph-option first", disabled: !!this.busy,
          onclick: () => void this.reply({ text: offer.text[l] }, "offer"),
        }, h("span", {}, this.busy === "offer" ? this.t("sending") : offer.label[l])),
        ...a.options.map((o, i) =>
          h("button", {
            id: `ph-${o.id}`, class: `ph-option${i === 0 && !offer ? " first" : ""}`, disabled: !!this.busy,
            onclick: () => void this.reply({ option: o.id }),
          }, h("span", {}, this.busy === o.id ? this.t("sending") : o.label[l]), vote && round.votes > 0 && h("small", {}, String(round.tally[o.id] ?? 0))),
        ),
        !vote && a.allow_text && this.textForm(),
      ),
      // The demo waits for an answer; say so, and what a real shift does when nobody answers.
      // Only a furnace start goes ahead on its own; any other request simply records no reply.
      h("p", { class: "ph-paused" }, this.t(a.kind === "prestart_hold" ? "paused" : "pausedOther").replace("#", a.deadline)),
      !vote && h("button", { id: "ph-skip", class: "ph-link ph-skip", disabled: !!this.busy, onclick: () => void this.reply({ option: "noreply" }) },
        this.busy === "noreply" ? this.t("sending") : this.t("skip")),
      why && h("p", { class: "ph-why" }, why),
      more && h("details", { class: "ph-more" }, h("summary", {}, this.t("more")), h("p", {}, more)),
    ];
  }

  private textForm() {
    if (!this.typing)
      return h("button", {
        id: "ph-type", class: "ph-link",
        onclick: () => {
          this.typing = true;
          this.render(true);
          document.getElementById("ph-text")?.focus();
        },
      }, this.t("type"));
    const input = h("input", {
      id: "ph-text", maxlength: 80, autocomplete: "off", enterkeyhint: "send", placeholder: this.t("typeHint"), "aria-label": this.t("typeLabel"),
      oninput: () => (this.draft = input.value),
    });
    input.value = this.draft;
    return h("div", { class: "ph-textwrap" },
      h("form", {
        class: "ph-textform",
        onsubmit: (e: Event) => {
          e.preventDefault();
          if (input.value.trim()) void this.reply({ text: input.value.trim() });
        },
      }, input, h("button", { disabled: !!this.busy }, this.busy === "text" ? this.t("sending") : this.t("send"))),
      h("p", { class: "ph-privacy" }, this.t("privacy")),
    );
  }

  private optionLabel(id: string | null) {
    return this.view?.round?.advisory.options.find((o) => o.id === id)?.label[this.lang] ?? "";
  }

  private sent(): Child[] {
    const { round } = this.view!;
    const { mine, decision: d } = round!;
    const own = mine && (mine.option ? this.optionLabel(mine.option) : mine.text);
    const chosen = d && (d.summary?.[this.lang] ?? (d.option ? this.optionLabel(d.option) : ""));
    const other = d?.label && this.t("otherDecided").replace("#", d.label.replace(/\D/g, ""));
    // The host carried on without an answer: say so, not "answered on the lab screen".
    const none = d?.kind === "noreply";
    const head = none
      ? chosen || this.t("noReply")
      : d
        ? d.yours ? this.t("youDecided") : d.by === "vote" ? this.t("roomDecided") : d.by === "lab" ? this.t("labDecided") : other || this.t("sentTitle")
        : this.t(round!.mode === "vote" ? "voted" : "sentTitle");
    return [
      h("div", { class: `ph-icon${none ? "" : " ok"}`, "aria-hidden": "true" }, none ? "–" : "✓"),
      this.title(head),
      own && (!chosen || none || d?.by === "vote" || !d?.yours || (!mine?.option && chosen !== own)) && h("div", { class: "ph-said" }, h("small", {}, this.t("yourReply")), own),
      chosen && !none && h("div", { class: "ph-said chosen" }, h("small", {}, d.yours && mine?.option && !d.summary ? this.t("yourReply") : this.t("decision")), chosen),
      d?.tie && h("p", { class: "ph-hint" }, this.t("tie")),
      round!.mode === "vote" && this.tally(),
      !d && round!.mode === "vote" && this.countdown(),
      h("p", { class: "ph-lead" }, this.t(none ? "runsOn" : d ? "finishing" : round!.mode === "vote" ? "voteWait" : "reading")),
    ];
  }

  private tally() {
    const r = this.view!.round!;
    const top = Math.max(1, r.votes);
    return h("ul", { class: "ph-tally", "aria-label": this.t("votes") },
      ...r.advisory.options.map((o) => {
        const n = r.tally[o.id] ?? 0;
        const bar = h("i", { "aria-hidden": "true" });
        bar.style.width = `${(n / top) * 100}%`;
        return h("li", { class: r.decision?.option === o.id && "won" }, bar, h("span", {}, o.label[this.lang]), h("b", {}, String(n)));
      }));
  }

  private result(): Child[] {
    const o: LiveOutcome = this.view!.outcome!;
    // No warning went out, so there is no decision to check: say why, when the shift ended and that nothing counts.
    if (!o.advised) {
      const why = o.quiet ? QUIET_WORDS[o.quiet][this.lang] : "";
      const end = silentResult(o)[this.lang];
      return [
        h("p", { class: "ph-kicker" }, this.t("shiftResult")),
        h("h1", { tabindex: -1, class: "ph-verdict long" }, this.t("noWarning")),
        why && h("p", { class: "ph-lead" }, why),
        h("p", { class: "ph-lead ph-end" }, end),
        this.listen(`${this.t("noWarning")}. ${why} ${end}`),
        h("p", { class: "ph-lead ph-again" }, this.t("again")),
      ];
    }
    const { round } = this.view!;
    const d = round?.decision;
    const chosen = d && (d.summary?.[this.lang] ?? (d.option ? this.optionLabel(d.option) : d.kind === "noreply" ? this.t("noReply") : ""));
    const row = (name: Key, a: string, b: string) => h("tr", {}, h("th", { scope: "row" }, this.t(name)), h("td", {}, a), h("td", {}, b));
    const line = verdict(o)[this.lang];
    const timing = mostlyTiming(o)?.[this.lang];
    // The same four checks as the lab screen, so a result that does not count shows why.
    // A refusal or no reply changes nothing: that is "no change", not a failed check.
    const same = Math.abs(o.none.rs - o.act.rs) < 0.5 && Math.abs(o.none.kwh - o.act.kwh) < 0.05;
    const checks = [...o.checks, { id: "charge" as const, ok: o.none.rs - o.act.rs > 0.005, same }];
    return [
      h("p", { class: "ph-kicker" }, this.t("resultTitle")),
      h("h1", { tabindex: -1, class: `ph-verdict${o.credited ? " good" : ""}${line.length > 70 ? " long" : ""}` }, line.replace(/ kWh/g, "\u00a0kWh")),
      timing && h("p", { class: "ph-lead" }, timing),
      this.listen(timing ? `${line} ${timing}` : line),
      chosen && h("div", { class: "ph-said chosen" }, h("small", {}, d!.yours ? this.t("yourReply") : this.t("decision")), chosen),
      h("table", { class: "ph-table" },
        h("thead", {}, h("tr", {}, h("td", {}), h("th", { scope: "col" }, this.t("without")), h("th", { scope: "col" }, this.t("with")))),
        h("tbody", {},
          row("heats", String(o.none.heats), String(o.act.heats)),
          row("energy", `${grp(o.none.kwh)} kWh`, `${grp(o.act.kwh)} kWh`),
          row("cost", `₹${grp(o.none.rs)}`, `₹${grp(o.act.rs)}`),
        )),
      h("h2", { class: "ph-sub" }, this.t("checks")),
      h("ul", { class: "ph-checks" },
        ...checks.map((c) => {
          const state = c.ok ? "ok" : "same" in c && c.same ? "same" : "bad";
          return h("li", { class: state }, h("i", { "aria-hidden": "true" }, { ok: "✓", same: "–", bad: "✗" }[state]), h("span", {}, this.t(c.id)),
            h("b", {}, this.t(({ ok: "passed", same: "noChange", bad: "failed" } as const)[state])));
        })),
      h("p", { class: "ph-lead" }, this.t("again")),
    ];
  }
}

export function start(root: HTMLElement) {
  new Phone(root);
}
