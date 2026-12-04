# Nutrition thresholds: scientific justification (for your review)

Status: **approved on December 3, 2026.** Phase 1 implements these proposals. Your answers to the open decisions:

- An adult may save a target between 800 kcal and the warning line as a manual choice, with a persistent warning and no extra confirmation step.
- "Unspecified" sex uses the 1,500 kcal warning line.
- For an adult with a BMI under 17 who chooses fat loss: **a prominent warning only.** Fat loss stays available and is not replaced by maintenance. This overrides the "do not set a fat-loss plan by default" proposal in section 7.
- Add the CDC BMI-for-age warning for 16- and 17-year-olds choosing fat loss below the 85th percentile.
- Fix cardio double counting by asking the cardio type. Step-based cardio adds nothing beyond steps.
- The 1,000 kcal hard floor is replaced by the 800 kcal supervision line, together with the warning-line default.

Your policy (recorded in Phase 0): calculation-first, inspired by Calculator.net. Scientifically supported formulas set the numbers. 1,500 kcal (men) and 1,200 kcal (women) are prominent warning lines, not floors. Logging is never restricted. Projections always come from the target that is actually in use. Ages 16 and 17 keep the 1 lb/week cap and the existing calorie floors.

Each section gives what the code does today, what the evidence says, and the proposal. "Evidence strength" is my plain judgement of how firm the basis is.

---

## 1. Resting energy (BMR)

**Today.** Mifflin–St Jeor (`bmr()` in `src/lib/plan.ts`): 10 × kg + 6.25 × cm − 5 × age, plus 5 (male), −161 (female), or −78 (unspecified, the midpoint).

**Evidence.** Mifflin–St Jeor was the most accurate common prediction equation in a systematic review. It came within ±10% of measured resting energy in more healthy non-obese and obese adults than the other equations tested. It still misses by more than 10% for a meaningful minority, so every target is an estimate [1, 2]. Calculator.net uses it as its default.

**Proposal.** Keep Mifflin–St Jeor. Add one sentence to the plan explanation saying the estimate is typically within about 10% and is refined by logged weight trends. Do not add Katch–McArdle: the app doesn't collect body-fat percentage, and asking for it adds friction for little gain.

Evidence strength: **strong**.

## 2. Maintenance (TDEE)

**Today.**
- BMR × 1.15 baseline, which covers the thermic effect of food and minimal movement.
- Plus the larger of two daily-movement estimates:
  - Steps above 2,500 at 0.5 kcal per kg per 1,000 steps.
  - A lifestyle factor of 0 to 0.27 × BMR.
- Plus lifting at 3 METs net.
- Plus cardio at 5 METs net.

For a sedentary person this lands near BMR × 1.2. That matches the conventional "sedentary" multiplier. Calculator.net uses factors of 1.2 to 1.95.

**Evidence.**
- FAO/WHO/UNU describe sedentary-to-light lifestyles as a physical activity level of 1.40–1.69 × BMR, active as 1.70–1.99, and vigorous as 2.00–2.40 [3]. So the app's baseline sits at the conservative (low) end, which makes loss targets lower, not higher.
- The MET values are within the ranges in the Compendium of Physical Activities [4]. Moderate cardio is about 5–7 METs gross, and resistance training about 3.5–6 METs gross.
- The step cost of about 0.5 kcal/kg per 1,000 steps falls between the net and gross energy cost of walking.

**Confirmed issue: double counting.** Cardio minutes are added on top of steps. When the cardio is walking or running, the step count already includes it. With 10,000 steps a day plus 210 cardio minutes a week, the plan counts about 300 kcal of steps and 200 kcal of cardio for overlapping movement. The code's own explanation admits the estimate "can run high".

**Proposal.**
- Keep the structure.
- Ask what kind of cardio the user does. Step-based cardio (walking, running, hiking) doesn't add cardio calories beyond what steps already count. Other cardio (cycling, rowing, swimming, machines) does.
- Alternatively, count cardio minutes at their own cost and subtract the steps those minutes would have produced (about 100–160 steps a minute for walking or running).

I recommend the activity-type question because it's transparent and easy to explain. This is a Phase 1 design choice for you.

Evidence strength: **moderate**. Activity estimates are the least accurate part of any calculator.

## 3. Energy per kg of weight change

**Today.** 7,700 kcal/kg (3,500 kcal/lb), used as a static rule.

**Evidence.**
- The 3,500 kcal/lb rule is the standard planning approximation, and Calculator.net uses it.
- Dynamic models show it overpredicts long-term loss, because expenditure falls as weight falls [5, 6]. One rule of thumb from that work: each sustained 10 kcal/day change eventually moves body weight about 1 lb, with about half the change reached in a year.

**Proposal.** Keep 7,700 kcal/kg for the weekly pace and the near-term projection, since that is what people expect and can check. Label longer projections as estimates. Let the adaptive trend (actual logged weight change) correct the maintenance estimate over time, which the app already partly does in `projectGoal`. Don't introduce a full dynamic model: the spec asks to avoid complex adaptive algorithms unless they can be validated.

Evidence strength: **strong** that the rule is an approximation; **moderate** for the short-horizon use.

## 4. Pace of loss and gain

**Today.**
- Adult loss cap: 2 lb/week.
- Minor loss cap: 1 lb/week.
- Gain cap: 0.5% of body weight per week.
- Onboarding offers Gentle (0.35% of body weight), Steady (0.6%), and Faster (the cap).

**Confirmed issues.**
- Above about 333 lb, Steady is faster than Faster, so options fall out of order. This happens in 780 of 2,520 fat-loss profiles.
- Minors over about 167 lb are offered more than 1 lb/week.
- In 5,142 of 15,120 cases, the pace the user picks is not the pace the plan uses.

**Evidence.**
- US clinical guidelines recommend 1–2 lb/week from a deficit of about 500–1,000 kcal/day, or 500–750 kcal/day in the 2013 AHA/ACC/TOS guideline [7, 8]. Calculator.net says losing more than 2 lb/week should involve a doctor or registered dietitian, and advises against cutting more than about 1,000 kcal/day.
- In trained people, 0.5–1.0% of body weight per week preserves lean mass better than faster rates [9, 10].
- For muscle gain, 0.25–0.5% of body weight per week is the usual recommendation for limiting fat gain [11].

**Proposal.**
- Adult loss options: Gentle 0.25–0.35%, Steady 0.5%, Faster the lower of 1.0% of body weight and 2 lb/week.
- Options must always be strictly increasing and below the cap. For heavy users the cap binds earlier, and the labels show the real lb/week.
- Minors: the same percentages, capped at 1 lb/week, with options strictly increasing below that cap. Since the cap binds sooner for minors, heavy teens may see fewer distinct options.
- Gain stays at 0.15%, 0.25%, and 0.5%.
- When a calorie floor or ceiling changes the pace, the screen shows the pace that will actually happen, never the pace that was picked.

Evidence strength: **strong** for 1–2 lb/week, **moderate** for the percentage bands.

## 5. Calorie warning lines (adults)

**Today.** A hard floor of 1,000 kcal. When the requested pace would go lower, the target is silently clamped to 1,000 and the pace is recalculated. 183 of 28,800 default adult plans land exactly on 1,000. 2,355 default plans are under 1,200 (women) or 1,500 (men) with no warning.

**Evidence.**
- Harvard Health advises at least 1,200 kcal (women) and 1,500 kcal (men) unless medically supervised. Calculator.net cites this.
- The 2013 AHA/ACC/TOS guideline uses 1,200–1,500 kcal/day for women and 1,500–1,800 kcal/day for men as typical prescribed reducing diets [8].
- Very-low-calorie diets, at or below 800 kcal/day, require clinical supervision [7, 12].

**Proposal.** Separate two things:
- **The theoretical calculation:** maintenance minus the requested deficit. It is always shown when asked for, with no clamping.
- **The recommended plan:** what Simply Fit sets by default.

The rules:

| Line | Women | Men | Unspecified | What happens |
| --- | --- | --- | --- | --- |
| Warning line | 1,200 | 1,500 | 1,500 (conservative) | The default plan picks the fastest pace that stays at or above this line. If the requested pace needs less, the screen shows the theoretical number, says it is below the level usually advised without medical supervision, and offers the safer pace. |
| Supervision line | 800 | 800 | 800 | Below this is a very-low-calorie diet. It is never offered as a plan. The calculation can still be displayed with a clear "requires medical supervision" message. |
| Logging | none | none | none | Logged intake is never limited or blocked. |

Open decisions for you:
- **Can an adult save a target between 800 and the warning line?** My recommendation: yes, as a manual choice, with a persistent warning on the plan screen. Don't add a confirmation step unless you want one; your rules say to discuss new steps first.
- **Should "unspecified" sex use 1,500 or 1,200?** My recommendation is 1,500, because it doesn't give an unknown sex the lower line.
- **Should the current 1,000 kcal hard floor become the 800 supervision line?** My recommendation: yes, combined with the warning-line default above.

Evidence strength: **moderate**. The 1,200/1,500 figures are expert consensus, not trial-derived thresholds.

## 6. Deficit size and resting energy

**Evidence.** About 1,000 kcal/day is the upper end of the deficit guidelines describe for unsupervised plans [7]. Eating below resting energy (BMR) is a common calculator caution, but I found no trial-based threshold for it.

**Proposal.**
- A warning when the deficit exceeds 1,000 kcal/day or 25% of maintenance, whichever comes first. For lean users (BMI under 25), also warn above 1% of body weight per week.
- An informational note, not a warning, when the target is below estimated BMR, explaining that it is an estimate.

Evidence strength: **moderate** for the 1,000 kcal figure, **weak** for the BMR note (labeled as a heuristic).

## 7. BMI checks (adults)

**Evidence.** WHO adult categories: under 18.5 underweight, 18.5–24.9 normal, 25–29.9 overweight, 30 and over obese. Under 17 is moderate thinness, and under 16 is severe thinness [13]. BMI is a screening measure and misclassifies some muscular people.

**Proposal.**
- **Current BMI under 18.5 with a fat-loss goal:** a prominent warning, maintenance or gain suggested as the default, and a recommendation to speak to a clinician.
- **Current BMI under 17:** do not set a fat-loss plan by default; set maintenance. Showing the theoretical calculation still follows section 5. Hiding fat loss here is a restriction, so it needs your approval.
- **A goal weight implying a BMI under 18.5:** warn when the goal is set, in onboarding and in Settings.
- **BMI 30 and over:** no restriction. The protein reference weight already uses BMI 27, which is sensible.

Evidence strength: **strong** for the categories, **moderate** for using them as plan defaults.

## 8. Ages 16 and 17 (your decision: keep current behavior)

**Today.**
- Loss is capped at 1 lb/week.
- The floors are the higher of the sedentary estimated needs (1,800 female; 2,400 male and unspecified) and maintenance minus a 1 lb/week deficit [14].

**Confirmed bypasses (to fix without changing the policy):**
- Onboarding offers more than 1 lb/week to minors over about 167 lb.
- The 7,000 kcal ceiling can push a minor past the cap. This only happens with inputs outside the UI limits.
- The explanation claims the cap even when it's exceeded.
- Saved macros can go below the minor floor at the engine level.

**Evidence for an addition (warning only).** The American Academy of Pediatrics advises against encouraging dieting in adolescents and recommends attention to disordered-eating risk [15]. CDC BMI-for-age categories: under the 5th percentile underweight, 5th to under 85th healthy, 85th to under 95th overweight, 95th and over obesity [16].

**Proposal.** Keep your policy exactly. Optionally add a BMI-for-age warning for 16- and 17-year-olds who pick fat loss while under the 85th percentile, suggesting maintenance and speaking to a doctor. This needs the public CDC LMS (BMI-for-age reference) data table, which is small. It is a warning, not a restriction, but it is new medical-safety copy, so it's your call.

## 9. Macros

**Today.**
- Protein: 1.8–2.1 g/kg of reference weight.
- Fat: a minimum of 0.5 g/kg, with 0.6 g/kg preferred.
- Carbohydrates: at least 50 g.
- Manual macro editing only checks that values are finite and non-negative, and that total calories are in range. A plan with 0 g protein or 0 g fat can be saved with no warning.

**Evidence.**
- **Protein.** The RDA is 0.8 g/kg [17]. For people who train, the ISSN position is 1.4–2.0 g/kg/day [18]. A meta-analysis found muscle gains plateau around 1.6 g/kg/day, with an upper confidence bound near 2.2 [19]. During a deficit, lean athletes may benefit from more [9]. The app's 1.8–2.1 g/kg fits.
- **Fat.** The adult acceptable range is 20–35% of calories, and essential fatty acids have their own adequate intakes [17]. Contest-prep guidance accepts 15–30% for short periods [9].
- **Carbohydrates.** The RDA is 130 g/day, based on the brain's glucose use, and the acceptable range is 45–65% of calories [17]. Lower-carbohydrate diets are a legitimate choice for many adults.
- **Fiber.** 14 g per 1,000 kcal [17].
- **Energy.** Atwater factors: protein 4, carbohydrate 4, fat 9 kcal/g.

**Proposal.** Show warnings in the macro editor and on the plan. Block nothing except impossible values: negative, non-finite, or macros that don't add up to the calorie target.

| Check | Level | Reason |
| --- | --- | --- |
| Protein under 0.8 g/kg | Warning | Below the RDA |
| Protein over 3.0 g/kg | Note | Above studied ranges; ask a clinician if you have kidney disease |
| Fat under 20% of calories or under 0.5 g/kg | Warning | Below the acceptable range |
| Fat under 15% of calories | Strong warning | Below even short-term contest-prep ranges |
| Carbohydrates under 130 g | Note | Below the RDA, and fine for low-carb by choice |
| Macro calories more than 5% (or 50 kcal) from the target | Block saving | Arithmetic inconsistency, not a health judgement |
| Minors: total under the floor | Block (existing rule) | Your policy |

Evidence strength: **strong** for the reference values. The warning levels are my judgement.

## 10. Consistency rules (not medical, but required by your spec)

- Every screen shows numbers from the same plan: Onboarding, Plan, Progress, Today, and Settings.
- If a floor, ceiling, or cap changes anything, the screen says so and shows the resulting pace.
- Changing the goal weight in Settings recomputes the timeline. Today it leaves the plan explanation stale.
- The Progress and Plan timelines use the same starting weight and pace rule. Today Progress uses the latest logged weight and Plan uses the intake weight.

---

## Sources

1. Mifflin MD, St Jeor ST, Hill LA, Scott BJ, Daugherty SA, Koh YO. A new predictive equation for resting energy expenditure in healthy individuals. *Am J Clin Nutr.* 1990;51(2):241–247.
2. Frankenfield D, Roth-Yousey L, Compher C. Comparison of predictive equations for resting metabolic rate in healthy nonobese and obese adults: a systematic review. *J Am Diet Assoc.* 2005;105(5):775–789.
3. FAO/WHO/UNU. *Human energy requirements.* Report of a Joint Expert Consultation. Rome; 2004.
4. Ainsworth BE, Haskell WL, Herrmann SD, et al. 2011 Compendium of Physical Activities. *Med Sci Sports Exerc.* 2011;43(8):1575–1581.
5. Hall KD, Sacks G, Chandramohan D, et al. Quantification of the effect of energy imbalance on bodyweight. *Lancet.* 2011;378(9793):826–837.
6. Thomas DM, Gonzalez MC, Pereira AZ, Redman LM, Heymsfield SB. Can a weight loss of one pound a week be achieved with a 3500-kcal deficit? *Int J Obes.* 2013;37(12):1611–1613.
7. National Heart, Lung, and Blood Institute. *Clinical Guidelines on the Identification, Evaluation, and Treatment of Overweight and Obesity in Adults.* 1998.
8. Jensen MD, Ryan DH, Apovian CM, et al. 2013 AHA/ACC/TOS guideline for the management of overweight and obesity in adults. *Circulation.* 2014;129(25 Suppl 2):S102–S138.
9. Helms ER, Aragon AA, Fitschen PJ. Evidence-based recommendations for natural bodybuilding contest preparation: nutrition and supplementation. *J Int Soc Sports Nutr.* 2014;11:20.
10. Garthe I, Raastad T, Refsnes PE, Koivisto A, Sundgot-Borgen J. Effect of two different weight-loss rates on body composition and strength and power-related performance in elite athletes. *Int J Sport Nutr Exerc Metab.* 2011;21(2):97–104.
11. Iraki J, Fitschen P, Espinar S, Helms E. Nutrition recommendations for bodybuilders in the off-season: a narrative review. *Sports (Basel).* 2019;7(7):154.
12. National Institute for Health and Care Excellence. *Obesity: identification, assessment and management* (CG189). Very-low-calorie diets section.
13. World Health Organization. *Obesity: preventing and managing the global epidemic.* WHO Technical Report Series 894; 2000.
14. U.S. Department of Agriculture and U.S. Department of Health and Human Services. *Dietary Guidelines for Americans, 2020–2025*, Appendix 2, Table A2-2.
15. Golden NH, Schneider M, Wood C; Committee on Nutrition; Committee on Adolescence; Section on Obesity. Preventing obesity and eating disorders in adolescents. *Pediatrics.* 2016;138(3):e20161649.
16. Centers for Disease Control and Prevention. BMI-for-age percentiles, CDC 2000 growth charts (Kuczmarski RJ et al., *Vital Health Stat 11*, 2002;(246)).
17. Institute of Medicine. *Dietary Reference Intakes for Energy, Carbohydrate, Fiber, Fat, Fatty Acids, Cholesterol, Protein, and Amino Acids.* National Academies Press; 2005.
18. Jäger R, Kerksick CM, Campbell BI, et al. International Society of Sports Nutrition position stand: protein and exercise. *J Int Soc Sports Nutr.* 2017;14:20.
19. Morton RW, Murphy KT, McKellar SR, et al. A systematic review, meta-analysis and meta-regression of the effect of protein supplementation on resistance training-induced gains in muscle mass and strength in healthy adults. *Br J Sports Med.* 2018;52(6):376–384.
20. Calculator.net Calorie Calculator, accessed December 3, 2026: Mifflin–St Jeor default, activity factors 1.2–1.95, 3,500 kcal/lb, a maximum of about 1,000 kcal/day deficit, a doctor or registered dietitian for more than 2 lb/week, and Harvard Health's 1,200/1,500 kcal minimums unless supervised.
