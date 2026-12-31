# Trips with several cities

Status: proposed, 31 December 2026. Built in three stages with the recommended answers below, waiting for the owner's yes.

## Context

A trip has one `destination`, a day count and a list of days. Weather, map, place search, time zone, reminders and Atlas all read `destination`, so a Jaipur, Agra and Delhi trip gets Jaipur's answers on every day.

**How others do it**

- **[Stippl](https://www.stippl.io/itinerary-planner):** an ordered list of destinations. Dragging one updates the plan, and transport sits between stops. This is the closest to what we want.
- **[Wanderlog](https://wanderlog.com/blog/faq):** can't move whole days yet. You tick the places and move them.
- **[Roadtrippers](https://roadpass.canny.io/roadtrippers/p/dates-should-update-when-itinerary-changes):** users have asked since 2022 for later dates to shift when an earlier stop changes.
- **[TripCreator](https://articles.tripcreator.com/en/change-itinerary-duration):** shortening a trip deletes content from its end.
- **[TripIt](https://www.flyertalk.com/forum/28923732-post17.html):** a user says the day's city comes from that night's hotel (search excerpt only; the page didn't open).
- **Google:** we found no official days-per-city feature.

The lesson: move whole days with their city, and never drop stops from the end unasked.

## Decision

**Data.** One optional field on the trip:

`places?: [{ id, name, days, fare? }]`

- It is absent for one city and holds 2 to 5 entries otherwise. Existing trips don't change.
- `fare` is the cost of reaching this city from the one before, for the whole group, in the trip's currency. Unset means missing; 0 means free. The first city has none.
- Coordinates and country are looked up by name, as now. Nothing about the city is stored on a day.

**Always true, enforced by the server**

- `places[0].name === destination`
- The sum of `places[].days` equals `trip.days`.
- With a start date, `endDate` is the start plus `days - 1`.

**Which city a day is in.** Count through `places` in order. The first day of every city after the first is a travel day, and it belongs to the city you arrive in.

**Helpers**, in a new `shared/places.ts`:

| Helper                      | Answers                                                                 |
| --------------------------- | ----------------------------------------------------------------------- |
| `placesOf(trip)`            | The cities. An old trip gives one, made from `destination` and `days`.  |
| `placeOn(trip, dayIndex)`   | That day's city, and `from` on a travel day                             |
| `arrangePlaces(trip, next)` | The new days, where each old day went, and the stops left without a day |
| `missingFares(trip)`        | The legs with no fare                                                   |

**What happens to stops and votes**

| Change                            | Result                                                |
| --------------------------------- | ----------------------------------------------------- |
| Add a city, or give one more days | Empty days are added. Nothing else moves.             |
| Reorder                           | Each city's days move whole, with stops and votes.    |
| Rename                            | Stops stay on their days.                             |
| Give a city fewer days            | Its last days go. Their stops need an answer (below). |
| Remove a city                     | All its days go. Their stops need an answer.          |

If a day that is going has stops, we name them, with their votes, and ask:

- **Move them** (default): to the same city's last remaining day. For a removed city, to the last day of the city before it, or to day 1.
- **Delete them.**

The server refuses the change until it has that answer. Moved stops keep their id, votes and time. Stops the group skipped stay in Skipped, on the matching day. Afterwards we say what happened: "4 stops from Agra are now on day 3 in Jaipur."

**Fares.** They count under Transport, and the larger of fares or paid transport is used. While a leg has none, the budget says "Some fares between cities aren't included" and shows no amount left. A priced travel stop on the arrival day also counts as that leg's fare. Reordering clears only the fares whose leg changed.

**Limits.** 2 to 5 cities; whole days, at least 1 each; 365 in total; names up to 200 characters; fares up to the existing money limit. The same city can appear twice, but not twice in a row.

**Guests** see city names, days and each day's city. They never see fares. Their cost per person already includes them.

## What we'll build

1. **Places and days.** Cities in the planner and on the trip page, one draft per city, fares, and the city shown on each day for members, guests, invites and shared pages.
2. **Follow the day's city.** Weather, map, Places, packing, time zones and reminders. Any city abroad adds the passport items.
3. **Atlas and pasted plans.** Atlas knows each day's city. A pasted plan becomes several cities, which you check before saving.

## What we won't

Route ordering, fare estimates between cities, joining only some cities, separate budgets or votes, half days, or more than 5 cities.

## Open questions

|     | Question                                                                       | Recommended                                                                                      |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| 1   | What does "Draft" do with several cities?                                      | One draft per city, joined. It reuses the planner as it is, but asks the AI once per city.       |
| 2   | Is offering "Delete them" acceptable?                                          | Yes, if the stops are named and Move is the default.                                             |
| 3   | The "getting there and back" estimate assumes you go home from the first city. | Estimate home from the last city. It stays an estimate for home only.                            |
| 4   | Is a fare for one person or everyone?                                          | Everyone, like other journeys in the budget.                                                     |
| 5   | What if the currency or group size changes?                                    | Clear the fares and say so. Our calculated costs already clear then.                             |
| 6   | Should titles and messages name every city?                                    | No. They keep the first place; the trip page, guest room, invite and shared page list the route. |
| 7   | Should Atlas be able to add, remove or reorder cities?                         | Not yet. It points to the Cities panel.                                                          |
| 8   | Emergency numbers on a trip through two countries?                             | List each country in stage 2. One country's numbers would be wrong for the other.                |

## Risks

- **Votes during a rearrange.** Save only if nobody else wrote meanwhile; otherwise read again and retry.
- **Atlas cards and Undo use day numbers.** Rearranging cancels the ones still open.
- **Several drafts take longer** and use shared lookup limits. Run them together. If one city fails, keep its days empty and say so.
- **Older open tabs** know nothing about cities. The server refuses a day or destination change that would break the list.
- **A same-named town elsewhere** can still be picked, as today.

## Tests

- **Unit:** which city each day is in; travel days; add, reorder, rename, shorten, remove; the same city twice; an old trip.
- **Server:** the refusal, both answers, a vote landing mid-change, skipped stops, roles, limits, and no fares in anything guests receive.
- **Browser, end to end, with AI answers faked:** create, edit, reorder, remove a city, vote, budget, guest view, and an old one-city trip.
