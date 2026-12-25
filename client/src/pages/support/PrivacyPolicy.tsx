import { Link } from "wouter";
import { LegalPage, type Clause } from "@/components/page/PublicPage";

// Says what the code does, service by service. Changing what is stored or
// sent means changing this; privacyPolicy.test.tsx catches a new service.
const CLAUSES: Clause[] = [
  {
    title: "What you give us",
    body: (
      <ul>
        <li>
          <strong>Your account:</strong> name, email address and password. The password is stored
          scrambled, so we can't read it. If you sign in with Google, we get your name, email
          address and profile picture from Google.
        </li>
        <li>
          <strong>Your profile, if you fill it in:</strong> phone number, home city, food needs,
          interests and photo.
        </li>
        <li>
          <strong>Your trips:</strong> places, dates, plans, budget, expenses, notes, packing lists,
          votes, and journal entries with their photos.
        </li>
        <li>
          <strong>Joining a trip room without an account:</strong> the nickname you pick and your
          votes.
        </li>
        <li>
          <strong>Messages:</strong> your chats with Atlas, and any feedback you send.
        </li>
      </ul>
    ),
  },
  {
    title: "What we record when you visit",
    body: (
      <>
        <p>
          For each sign-in we keep your IP address and browser type, so you can see and end your own
          sessions. A cookie keeps you signed in. We don't use advertising or tracking cookies.
        </p>
        <p>
          We ask your browser before using your location. It is used to find places, weather and
          help near you.
        </p>
      </>
    ),
  },
  {
    title: "Who can see a trip",
    body: (
      <ul>
        <li>
          <strong>You and the people you add</strong> see the whole trip, including the budget and
          the trip's journal.
        </li>
        <li>
          <strong>Friends who join by invite link to vote</strong> see the place, dates, plan,
          votes, and who's in. They don't see the budget, expenses, notes, journal, packing lists or
          anyone's email address.
        </li>
        <li>
          <strong>Anyone holding an invite link</strong> sees the place, dates, plan, votes and
          first names before joining. You can reset or turn off the link.
        </li>
        <li>
          <strong>Anyone holding a public share link</strong> sees the place, dates and plan, with
          no names. You can turn sharing off.
        </li>
      </ul>
    ),
  },
  {
    title: "What we send to Google",
    body: (
      <>
        <p>Google handles this under its own privacy policy.</p>
        <ul>
          <li>
            <strong>Gemini</strong> writes the replies when you chat with Atlas, ask for a plan,
            import one, or ask for a packing list, budget advice or help with a journal entry. It
            gets what you typed and what the answer needs: your trip, including its budget, expenses
            and notes, your name, your home city, food needs, interests and recent trips. It can
            also fill in for the weather and translation services below. We don't send it your email
            address, password or photos.
          </li>
          <li>
            <strong>Google Places</strong> gets the places you search for, and your location when
            you look for somewhere nearby. It gets your destination when we need a photo of it.
          </li>
          <li>
            <strong>Google Translate</strong> gets the phrases you translate.
          </li>
          <li>
            <strong>Google Maps</strong> opens when you tap a directions link. It gets the place
            you're going to, and what your browser or its app sends it.
          </li>
        </ul>
        <p>Leave out of notes and chats anything you wouldn't want sent there.</p>
      </>
    ),
  },
  {
    title: "Other services we use",
    body: (
      <ul>
        <li>
          <strong>Weather:</strong> OpenWeather and Open-Meteo get the place or location you're
          checking.
        </li>
        <li>
          <strong>Finding places:</strong> OpenStreetMap and Photon get place names and locations.
          Wikipedia gets place names, to find photos, and your browser loads those photos from
          Wikimedia.
        </li>
        <li>
          <strong>Maps:</strong> your browser loads map pictures from OpenTopoMap, or Esri if you
          pick Streets. They see your IP address and the area on the map.
        </li>
        <li>
          <strong>Money and phrases:</strong> Frankfurter gets the currencies you compare. MyMemory
          gets phrases when the other translators are down.
        </li>
        <li>
          <strong>Email and alerts:</strong> Resend delivers our emails. If you turn on
          notifications, your browser's maker delivers them.
        </li>
        <li>
          <strong>Errors:</strong> when something breaks, Sentry gets the error message, where in
          our code it happened and the kind of page. We take out quoted text, email addresses, links
          and IDs first, and your browser never contacts Sentry, so it doesn't get your IP address.
        </li>
        <li>
          <strong>Hosting:</strong> the app runs on Render and its data is stored with MongoDB
          Atlas.
        </li>
      </ul>
    ),
  },
  {
    title: "What we count",
    body: (
      <p>
        We keep daily totals of trips created, invites shared, guests joined and trips that got a
        first vote, and of trips where a guest voted. They are only numbers, kept in our own
        database, with nothing about you or your trip in them. The trip itself carries a mark so
        it's counted once, and that goes when the trip is deleted. We don't use an analytics
        service.
      </p>
    ),
  },
  {
    title: "How long we keep it",
    body: (
      <>
        <p>
          We keep your account and trips until you delete them. Deleting your account from your
          profile removes your trips, journal, packing lists, chats, votes and sessions straight
          away. Encrypted backups can hold a copy for up to 30 days more.
        </p>
        <p>
          Trying the app as a guest: we delete the guest and their trips after 30 days once they're
          signed out for good. Joining a trip room by nickname: we delete the nickname and votes
          about a week after the trip ends, or after 90 days without changes if the trip has no
          dates, and never sooner than 30 days after you joined. If you create an account while
          you're a guest, your place on the trip and your votes become part of it.
        </p>
      </>
    ),
  },
  {
    title: "Questions",
    body: (
      <p>
        We don't sell your data. To ask about it, or to get a copy, use the{" "}
        <Link href="/contact" className="underline">
          contact page
        </Link>
        .
      </p>
    ),
  },
];

export default function PrivacyPolicy() {
  return <LegalPage title="Privacy policy" updated="December 2026" clauses={CLAUSES} />;
}
