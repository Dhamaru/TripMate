# Screen audit

Started 25 December 2026. Each finding: where, what was wrong, how bad, and whether it is fixed.

**How it was checked.** Every route at 390 and 1440 px, light and dark, in a browser against a
local server and database: signed out, new user, several trips, and a guest who joins, drops out,
comes back and leaves. Then again with every API answer slow, failing (500) and empty. AI and paid
place lookups were mocked. Severity: **high** misleads people or loses their work, **medium** gets
in the way, **low** is untidy.

**The fixes are spread over open pull requests**, named in the last column. Until those are merged,
the live app still has the problem.

## Where things stand

Nothing here is merged. Merge order: #14 costs and truth, #15 planner flow, #17 planner map; #12
trip photo, then #16 home and trips; #18 (this audit) any time. #13 (Mongoose 9) also needs
MongoDB 4.4 or newer confirmed. Next command: `gh pr view 14`.

## Is it true?

| Screen        | Problem                                                                                                                             | Severity | Fixed                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------- |
| Planner       | Plans were topped up with places that don't exist ("City Museum", "Grand Temple")                                                   | High     | Yes, #14                                       |
| Planner       | Total cost came from the model; the budget was dropped before it was read, then raised 1.5x on the last try                         | High     | Yes, #14                                       |
| Planner       | Meal prices were random numbers                                                                                                     | High     | Yes, #14                                       |
| Planner, trip | Travel legs "from Hotel" when nobody had chosen a hotel                                                                             | High     | Yes, #14                                       |
| Planner       | "Confidence in this plan" had nothing behind it                                                                                     | Medium   | Yes, #14                                       |
| Trip, Places  | Quiet spots were made up, and for an unknown place came from Vadodara                                                               | High     | Yes, #14                                       |
| Trip, Places  | The same stock tips for every place when Atlas was down                                                                             | Medium   | Yes, #14                                       |
| Weather       | When the forecast failed, the model or the season supplied one                                                                      | High     | Yes, #14                                       |
| Home          | Wind was labelled km/h but was in m/s                                                                                               | Medium   | Yes, #16                                       |
| Currency      | When today's rate failed, a fixed old rate was shown                                                                                | High     | Yes, #14                                       |
| Trip, Budget  | Said "spending faster than planned" before the trip had started                                                                     | Medium   | Yes, #14                                       |
| Trip, Budget  | Planned total left out stay, food and transport                                                                                     | High     | Yes, #14                                       |
| Trip, Budget  | Changing the number of people or days kept the old costs                                                                            | High     | Yes, #14: they are removed                     |
| Emergency     | An answer without a country would have shown India's 100, 108 and 101                                                               | High     | Yes, audit PR. Not reachable today             |
| Packing       | A starter list looked like one you had made                                                                                         | Low      | Yes, audit PR                                  |
| Atlas chat    | Its budget breakdown splits the money by fixed shares, not by the checked prices                                                    | Medium   | No. Changing Atlas needs a live AI check       |
| Trip, Budget  | The day-of-travel fare is a rough estimate from distance (labelled as one)                                                          | Low      | No. Needs a fare source                        |
| Trip, Plan    | A stop with both a cost and an entry fee shows only the cost; the Budget tab adds both, so on some old plans one price counts twice | Medium   | No. Old plans need a decision on which to keep |

## Is what they typed kept?

| Screen        | Problem                                                                                          | Severity | Fixed         |
| ------------- | ------------------------------------------------------------------------------------------------ | -------- | ------------- |
| Packing       | If saved lists failed to load, the starter list appeared as yours, and saving made a second list | High     | Yes, audit PR |
| Planner       | A refresh or signing in again emptied the form                                                   | High     | Yes, #15      |
| Planner       | "Try another draft" threw the old draft away first                                               | High     | Yes, #14      |
| Planner       | Leaving an unsaved draft gave no warning                                                         | High     | Yes, #14      |
| Trips         | A deleted trip stayed in the list until a reload                                                 | Medium   | Yes, #16      |
| Notifications | Read, delete and mute looked done when the server had refused                                    | Medium   | Yes, audit PR |

## Is the next step obvious?

| Screen         | Problem                                               | Severity | Fixed    |
| -------------- | ----------------------------------------------------- | -------- | -------- |
| Planner        | Save came before the plan it saves                    | Medium   | Yes, #14 |
| Planner        | No way to stop a draft, and no word after a long wait | Medium   | Yes, #15 |
| Home, new user | Five feature descriptions and no place to type        | Medium   | Yes, #16 |
| Trips          | Nothing on a trip said what to do next                | Medium   | Yes, #16 |

## What does a guest, a dropout or a second person see?

| Screen    | Problem                                                                           | Severity | Fixed    |
| --------- | --------------------------------------------------------------------------------- | -------- | -------- |
| Trips     | Delete was offered to people who don't own the trip                               | Medium   | Yes, #16 |
| Trip room | Join, vote, "Can't make it", coming back, leaving and rejoining: no problem found | -        | -        |

## Do empty, loading and error states help?

| Screen                                   | Problem                                                   | Severity | Fixed         |
| ---------------------------------------- | --------------------------------------------------------- | -------- | ------------- |
| Notifications                            | A failed load read "Nothing yet"                          | Medium   | Yes, audit PR |
| Before you go, Home, Packing             | A failed weather lookup was treated as an answer          | Medium   | Yes, #14      |
| Trip, invite, shared trip, journal entry | While loading there is no page heading for screen readers | Low      | No            |

| Planner | When the server was down it said to check the spelling of the place | Medium | Yes, #15 |

## Is there anything nobody needs?

| Screen            | Problem                                      | Severity | Fixed                              |
| ----------------- | -------------------------------------------- | -------- | ---------------------------------- |
| Signed-in devices | Showed the browser's raw identification text | Low      | Yes, audit PR: "Chrome on Windows" |

## Not checked

- Real AI drafts and paid place lookups. Everything about them was tested with fixed answers.
- Real phones, and browsers other than Chromium.
- The desktop and Android wrappers.
- `crowd/debug/seed` still makes random crowd numbers. It is a development tool.
