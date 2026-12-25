---
name: TripMate
description: See where you're going, who's in, and vote.
colors:
  ground: "#12100E"
  text: "#F6F0E6"
  soft: "#B8AFA4"
  edge: "#83796E"
  hair: "#2D2824"
  raise: "#1E1A17"
  action: "#CF1D17"
  action-down: "#A81410"
colors-light:
  ground: "#F6F0E6"
  text: "#12100E"
  soft: "#5B534B"
  edge: "#80766B"
  hair: "#DDD3C5"
  raise: "#EBE2D4"
typography:
  tall: "League Gothic, width 75 to 100, weight 400 only"
  sans: "Anek Latin, 400 to 700"
rounded: "4px everywhere"
---

# TripMate design

A trip is a place, a few friends and a list of decisions. The interface shows those three things as large as it can and stays out of the way of everything else.

## Rules that decide everything

1. **The place is the picture.** A destination gets a full-bleed photo we hold a licence for, with its credit visible. No licence, no photo: the name is set as a poster, printed in the inverse of the page. Never an empty box, a gradient or a stock stand-in.
2. **Red means "do this".** `--action` fills the one main action on a screen, and the moment that follows it. Nothing else is red: not errors, not links, not badges, not charts. A screen with two red buttons is wrong.
3. **People are initials, votes are a head count.** Friends are tall initial tiles with their full name (`Crew`). Each spot shows how many are in (`Score`), tall and right-aligned, with "1 skipping" in small type under it only when someone is. No votes says "No votes". Top picks rank by in minus skipping but show who's in.
4. **Tall type is for names, times and numbers.** Destinations, page titles, day numbers, clock times and totals. Everything you read or tap is Anek Latin.
5. **Nothing loops.** One moment plays when someone votes in. Everything else moves only to show what a tap changed. Loading states are still.
6. **Dense screens are quiet.** Budget, packing, maps and forms use the same type and colour with one tall heading, then rows. No photo, no poster.

## Colour

Tokens live in `client/src/index.css` as `--ground --text --soft --edge --hair --raise --action --action-down --on-action`. The older shadcn names (`--background`, `--card`, `--border` and so on) are set from the same values, so Tailwind classes such as `bg-card` and `text-muted-foreground` follow.

| Token    | Use                                                    | Contrast on ground, dark / light |
| -------- | ------------------------------------------------------ | -------------------------------- |
| `text`   | Copy, icons, pressed state fill                        | 16.8 / 16.8                      |
| `soft`   | Secondary copy                                         | 8.8 / 6.7                        |
| `edge`   | Outline of anything you can operate                    | 4.5 / 3.9                        |
| `hair`   | Rules between rows, never a control                    | decoration                       |
| `raise`  | A surface above the page: tiles, sheets, fields in use | decoration                       |
| `action` | The main action                                        | white on it 5.5                  |

Meaning never rests on colour. Errors are bold and say what to do. Status is written out. Selected controls invert to `text` on `ground` and set `aria-pressed` or `aria-current`.

Never write `[var(--x)]/50` with a hex token; Tailwind drops it silently. Use `color-mix()` in CSS or the `rgb(var(--x-rgb)/50%)` form.

## Type

| Role              | Class        | Size                                                                   |
| ----------------- | ------------ | ---------------------------------------------------------------------- |
| Destination       | `Stage`      | Fitted to its column by `fitLine`                                      |
| Page title        | `PageHead`   | 2.75 to 4rem tall                                                      |
| Section title     | `.h-tall`    | 2.25 to 3rem tall                                                      |
| Whole-page notice | `RoomNotice` | Poster size on invites; `plain` caps it at 5rem for 404 and dead links |
| Number or time    | `.num`       | 1.5rem and up, tall                                                    |
| Row title         | `h3`         | 1.0625 to 1.1875rem, 600                                               |
| Copy              | body         | 1.0625rem / 1.45                                                       |
| Small             | `.small`     | 0.875rem, never below 0.8125rem                                        |

Sentence case. No tracked capitals, no eyebrows above titles, no monospace, no middle dots or arrows as decoration, no single coloured word in a headline. League Gothic has one weight; `font-synthesis` is off so a stray `font-bold` can't fake another.

## Shape and space

- Corners are 4px. Controls have a 2px `edge` outline and are at least 48px tall; nothing you tap is under 44px.
- Structure comes from rules and space. No shadows, and no boxes round groups of content. A box means "separate object": a sheet, a dialog, a menu.
- Lists are rows with a hairline, not grids of equal cards.
- Side padding is 1.25rem on phones, 2.5 to 3rem on wide screens.

## Layout

- **Phone:** one column. Stage or title first, then the thing to do. The tab bar is flush with the bottom edge and owns its space, so nothing sits under it.
- **Trip rooms** open with `ScrollHero`. The name scrolls away under the bar and is never scaled; the bar then carries it in small. The bar goes solid as soon as the page moves, so the name is never seen behind a button.
  - **Trip page and guest room (`reveal`):** the page opens on solid near-black with the name and no photo. On the first scroll the photo fades up behind the whole page and stays fixed. One veil runs from top to bottom with no bands or rules between the opening, the tabs and the plan: 80% solid in dark, 84% in light, as thin as 4.5:1 for small text allows over any photo. In light the near-black melts into cream. The tabs have no background until they stick, then a light blur. With no photo it stays plain; there is no poster here.
  - **Invite page:** the photo, or the poster, is there from the start. Each of our own photos has a `veil`, set by measuring 4.5:1 for the text over it.
  - The credit is under the name and again at the end of the page. Inside the app (`inApp`) the app header scrolls away and the hero's bar replaces it.
- **Wide (860px of room):** two columns on the other screens. What it's about stays on the left, what you do scrolls on the right. Dense screens keep a narrow left column for the title, filters and totals.
- **Atlas** is a button in the header, in the same place on every screen. It never floats over content.
- **Toasts** rise from the bottom, above the tab bar and any fixed action. They never cover the header or a button.
- Nothing scrolls sideways at 320px. Rows of chips or days may scroll inside themselves.

## Shared parts

| Part                                                             | Where                            |
| ---------------------------------------------------------------- | -------------------------------- |
| `Room`, `Stage`, `Crew`, `SpotTime`, `RoomNotice`, `RoomLoading` | `components/room/RoomParts.tsx`  |
| `ScrollHero`, `useScrolledPast`                                  | `components/room/ScrollHero.tsx` |
| `VotePrompt`, `TripBrief`, `DayStrip`                            | `components/room/Overview.tsx`   |
| `PageHead`, `Empty`, `Still`                                     | `components/page/PageParts.tsx`  |
| Controls (`Button`, `Input`, `Select`, `Tabs`, `Dialog`, toasts) | `components/ui/`                 |
| `.btn`, `.btn-main`, `.h-tall`, `.num`, `.rows`, `.split`        | `client/src/index.css`           |

One `default` button per screen: it is the red one. Everything else is `outline` or `ghost`. A destructive confirm is red only inside its own dialog, where it is the main action.

## States

- **Loading:** say what is loading, with still bars where content will land.
- **Empty:** a tall line that says what goes here, one sentence, one action.
- **Error:** what happened, then a way forward. No apology.
- **Offline:** a full-width line under the header, in inverse.
- **Expired or missing:** the `RoomNotice` poster.

## Motion

Under 250ms, ease-out, and only as an answer to a tap. The "I'm in" moment is the exception at 1050ms. The photo coming up behind a trip is the other, at 700ms, in opacity and transform only, and nothing ever takes over scrolling. With reduced motion everything lands in its final state at once.

## Access

Focus is a 3px `text` ring with a `ground` gap, on everything. Hold actions also work by holding Space or Enter. Icon-only buttons have a name. Heading order follows the page.

## Photos

Listed in `client/src/lib/destinationPhoto.ts` with author, licence and source, and in `client/src/assets/fonts/LICENSES.md` for type. Add one only with a licence that allows commercial use and changes, and show its credit wherever it appears.

## Voice

Plain verbs, what happens next, the same word all the way through a flow. Demo content is labelled as a demo. No invented numbers, quotes or users.
