# How well the Energy Advisor understands questions

The Advisor picks a topic with a small text classifier: logistic regression, trained on our own example questions. Code then builds the answer from the plant data. No large language model is used, and the question stays in the browser.

It answers only when the classifier is sure enough. Otherwise it says so and offers three questions.

## Tests on questions it had never seen

An independent reviewer model wrote both lists. Each was locked and scored once, on a fixed commit, before anyone tuned the Advisor on it.

| Test | Version | Questions | Right | "Not sure" | Wrong topic |
|---|---|---|---|---|---|
| List 1, 23 Dec 2026 | `1654e6f` | 180 | 109 | 59 | 12 |
| List 2, 23 Dec 2026, more specific questions | `b9e1a9c` | 150 | 65 | 77 | 8 |

- Off-topic questions were turned away in 27 of 30 cases on list 1 and 25 of 25 on list 2.
- When it did answer an on-topic question, the topic was right in 82 of 91 cases on list 1 and 40 of 48 on list 2.
- After scoring, both lists were used to improve the Advisor. The shipped version gets 158 and 96 of them right, but it has now seen those questions, so that is not a fair score.

## What this means

- Expect it to say "not sure" to many specific questions. The three questions it offers are the way out.
- Tamil is weaker than English. No native speaker has checked the Tamil, Tanglish or Hindi examples.
- These are written test questions, not questions from foundry staff.

To repeat the training: `cd web && node --experimental-strip-types scripts/train-advisor.mjs`. It uses no random numbers and gives the same file each time.
