# Legal text drafts (NOT LIVE)

Status: drafts for your review and for an attorney. Nothing here is published. The live `/terms`, `/privacy`
and `/medical` pages are unchanged and still describe the old "cloud AI" switch.

These ship in **one** version bump right before launch (see "How the bump works" at the end). I'm not a
lawyer. Treat the Washington My Health My Data Act (MHMDA) section in particular as a starting point to hand
to counsel, not as compliance advice.

---

## 1. AI is part of the product (Terms and Privacy)

Replaces the "When cloud AI is on / off" sentences in Terms (AI section) and Privacy (data we collect).

**Terms, AI section:**

> Simply Fit uses AI to estimate meals and to draft workouts. When you use those features, the text, photos,
> and voice notes you submit, along with your diet preferences and allergies, are sent to OpenAI to produce a
> reply, as the privacy policy describes. There is no setting that turns the AI off while you use those
> features; if you don't want your input sent to OpenAI, don't use them. You can still log food by hand.
> AI output can be inaccurate, incomplete, or unsuitable. We do not guarantee that an AI feature will be
> available or that a reply is fit for a particular purpose.

**Privacy, what we collect and share:**

> The text, photos, and voice notes you submit for a meal estimate or a workout draft are sent to OpenAI,
> along with your diet preferences and allergies. We send them through OpenAI's API to answer your request.
> We do not use them to build Simply Fit's own training set. Logging food by hand does not involve OpenAI.

**Privacy, delete the "privacy switch" sentence.** The sentence "The privacy switch in Settings controls cloud
AI only..." is removed, and the storage statement is folded into the paragraph above:

> Simply Fit stores the meals, workouts, and body details you save so the app can work.

**Privacy, processors list:** "OpenAI processes meal and workout requests when cloud AI is on" becomes
"OpenAI processes meal and workout requests to generate the reply."

---

## 2. Separate consent for AI and health data (decision needed, see the Phase 2 write-up)

The data model already supports a third document, `ai_health_data`, with its own version and its own
acceptance record. It is **dormant** (required version is `null`), so nothing prompts for it today.
Turning it on is a one-line change plus a UI step, and it is a new mandatory step, so it needs your decision.

Draft consent text, if you choose to use it (a separate checkbox, not bundled with the Terms):

> **Health and body data, and AI.** Simply Fit collects information about your body and health, such as your
> weight, height, age, sex, goals, activity, sleep, diet preferences, and allergies, and the foods you log. I
> agree that Simply Fit may collect and use this to build my plan, and may send the meal text, photos, voice
> notes, diet preferences, and allergies I submit to OpenAI to produce estimates and workout drafts. I can
> stop by deleting my account in Settings, which deletes this data.

Why a separate box at all: MHMDA requires consent to *collect* consumer health data that is separate from
consent to *share* it, and that consent must be a clear affirmative act, not buried in a general terms
acceptance. Whether Simply Fit's data counts as "consumer health data" under MHMDA (diet, weight and
fitness goals plausibly do), whether MHMDA applies to you (it covers businesses that target Washington
consumers, with no revenue threshold), and whether you need a standalone Consumer Health Data Privacy Policy
are exactly the questions for counsel.

If you choose not to add the box, the fallback is to keep the existing two boxes and put the AI/health
sentence above inside the Privacy Policy checkbox label, which is weaker.

---

## 3. Medical disclaimer: teen guidance (`/medical`)

Current text (live, now inaccurate):

> Ages 16 and 17 stay eligible. For those ages the plan will not set a loss faster than 1 lb a week, and it
> will not set calories below the sedentary estimate for that age and sex in the Dietary Guidelines for
> Americans.

Proposed (matches your Dec 4 decision that the floor never exceeds maintenance):

> Ages 16 and 17 stay eligible. For those ages the plan will not set a loss faster than 1 lb a week, and it
> will not set calories below the sedentary estimate for that age and sex in the Dietary Guidelines for
> Americans, or below your estimated maintenance if that is lower. The plan will not set a calorie surplus
> for a person who is 16 or 17.

Add, for everyone:

> If your plan would put you under the calorie level a clinician would normally supervise, or your goal
> weight would put your BMI in the underweight range, the app tells you so and explains the safer
> alternative. It does not stop you from logging food.

(That last paragraph describes the Phase 1 notices that are already built. Edit the thresholds to match
`docs/launch-hardening/nutrition-thresholds.md` if those change.)

---

## 4. Terms: how updates are handled

Current wording: "If the change needs a new agreement, the app will ask you to accept the new terms and the
privacy policy before you continue." With per-document versions this can be more precise:

> If we change one of these documents in a way that needs your agreement, the app will ask you to accept
> that document before you continue. Documents that did not change are not asked again.

---

## How the bump works

1. Edit the three pages with the text you approved.
2. In `src/lib/legal.ts`, change `REQUIRED_LEGAL` versions (`terms`, `privacy`, and `ai_health_data` if you
   adopt it) and `LEGAL_UPDATED`.
3. Deploy. Everyone sees the agreement screen once, for only the documents that changed. New signups accept
   at the new versions on the signup form and are not asked again.

Do **not** deploy the current working tree before this bump: the code no longer has the AI switch, and the
live legal pages say it does.
