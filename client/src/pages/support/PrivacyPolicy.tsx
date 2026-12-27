import { LegalPage, RunBy, type Clause } from "@/components/page/PublicPage";

// The owner's text. Changing what is stored or sent means changing this;
// privacyPolicy.test.tsx catches a new service.
const CLAUSES: Clause[] = [
  {
    title: "What you give us",
    body: (
      <>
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
            <strong>Your trips:</strong> places, dates, plans, budget, expenses, notes, packing
            lists, votes, and journal entries with their photos.
          </li>
          <li>
            <strong>Your map pins:</strong> the place, name, note and colour of each pin you save.
          </li>
          <li>
            <strong>Joining a trip room without an account:</strong> the nickname you pick and your
            votes.
          </li>
          <li>
            <strong>Messages:</strong> your chats with Atlas, and any feedback you send.
          </li>
          <li>
            <strong>Crowd reports:</strong> if you report how busy a place is, we keep the location,
            the level and the time, but not who sent it. Anyone using the map can see it.
          </li>
        </ul>
      </>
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
          When you join a trip from an invite link, a second cookie holds a code for up to a year.
          It holds no name or trip. If you leave or are removed, it lets us tell that this browser
          was on the trip, so that link stays closed until the organiser allows you back.
        </p>
        <p>
          We keep the time zone your device is set to, so reminders before a trip reach you by day.
          Nobody else sees it.
        </p>
        <p>We keep the date and time you confirmed you are 18 or older and agreed to our terms.</p>
        <p>
          Atlas can keep a short memory of how you travel, to suit its plans to you: your pace,
          travel style, how much budget matters, food needs, favourite kinds of places, and how many
          trips you have planned.
        </p>
        <p>
          Your browser keeps copies of trips you open for up to a week, so they work offline. They
          are cleared when you sign out.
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
      <>
        <ul>
          <li>
            <strong>You and the people you add</strong> see the whole trip, including the budget and
            the trip's journal.
          </li>
          <li>
            <strong>Friends who join by invite link to vote</strong> see the place, dates, plan,
            votes and who's in, with members' first and last names and profile photos. They don't
            see the budget, expenses, notes, journal, packing lists or anyone's email address.
          </li>
          <li>
            <strong>Anyone holding an invite link</strong> sees the place, dates, plan, votes and
            first names before joining.
          </li>
          <li>
            <strong>Anyone holding a public share link</strong> sees the place, dates and plan, with
            no names.
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "What we send to Google",
    body: (
      <>
        <p>
          TripMate uses Google Maps APIs. Google handles what it receives under the{" "}
          <a
            className="link"
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noreferrer"
          >
            Google Privacy Policy
          </a>
          , which forms part of this policy for those features.
        </p>
        <ul>
          <li>
            <strong>Gemini</strong> writes Atlas's replies and plans. It gets what you typed and
            what the answer needs: your trip, including its budget, expenses and notes, your name,
            home city, food needs, interests and recent trips. It can also fill in for the weather
            and translation services. If you ask Atlas to polish a journal entry or write a recap,
            it gets the journal text. A trip recap includes what other members wrote. If you type an
            email address to Atlas, for example to add someone to a trip, Gemini gets it too.
            Otherwise we don't send it your email address, and we never send your password or
            photos.
          </li>
          <li>
            <strong>Google Places</strong> gets the places you search for, your location when you
            look for something nearby, and your destination when we need a photo of it. Our server
            fetches those photos from Google and passes them on, so your browser doesn't contact
            Google for them.
          </li>
          <li>
            <strong>Google Translate</strong> gets the phrases you translate.
          </li>
          <li>
            <strong>Google Maps</strong> opens when you tap a directions link, and gets the place
            you're going to.
          </li>
        </ul>
        <p>Leave out of notes and chats anything you wouldn't want sent there.</p>
      </>
    ),
  },
  {
    title: "Other services we use",
    body: (
      <>
        <ul>
          <li>
            <strong>Weather:</strong> OpenWeather and Open-Meteo get the place or location you're
            checking.
          </li>
          <li>
            <strong>Finding places:</strong> OpenStreetMap and Photon get place names and locations.
            Wikipedia gets place names to find photos, and your browser loads those photos from
            Wikimedia.
          </li>
          <li>
            <strong>Directions:</strong> openrouteservice, run by HeiGIT in Germany, gets your
            location and where you're going when you start directions on our maps, and again if you
            leave the route. When you search on a map it gets what you type, and your location to
            within about 1 km or your trip's destination. This goes through our server without your
            name, account or IP address, and we don't store it.
          </li>
          <li>
            <strong>Maps:</strong> your browser loads maps from OpenFreeMap, or OpenTopoMap if you
            pick Terrain. A map you download for offline use comes from OpenFreeMap too. They see
            your IP address and the area on the map.
          </li>
          <li>
            <strong>Money and phrases:</strong> Frankfurter gets the currencies you compare.
            MyMemory gets phrases when the other translators are down.
          </li>
          <li>
            <strong>Email and alerts:</strong> Brevo delivers our emails. If you turn on
            notifications, your browser's maker delivers them.
          </li>
          <li>
            <strong>Errors:</strong> Sentry gets the error message, where in our code it happened
            and the kind of page. We take out quoted text, email addresses, links and IDs first.
            Your browser never contacts Sentry.
          </li>
          <li>
            <strong>Hosting:</strong> the app runs on Render and its data is stored with MongoDB
            Atlas.
          </li>
        </ul>
        <p>Some of these services process data outside India.</p>
      </>
    ),
  },
  {
    title: "What we count",
    body: (
      <>
        <p>
          We keep daily totals of trips created, invites shared, guests joined and votes. They are
          only numbers, with nothing about you or your trip in them. We don't use an analytics
          service.
        </p>
      </>
    ),
  },
  {
    title: "How long we keep it",
    body: (
      <>
        <p>
          We keep your account and trips until you delete them. Deleting your account from your
          profile removes your trips, journal, packing lists, chats, votes and sessions straight
          away. Encrypted backups can hold a copy for up to 30 days more. Files attached to feedback
          are deleted after 180 days, and crowd reports after 7 days.
        </p>
        <p>
          Two small records are not removed with your account and delete themselves instead: when an
          AI plan fails, we keep your user ID, the destination and the reason for 60 days, and we
          keep daily counts of the Google lookups made for you for 2 days.
        </p>
        <p>
          If you try the app as a guest, we delete the guest and their trips after 30 days once
          they're signed out for good. If you join a trip room by nickname, we delete the nickname
          and votes about a week after the trip ends, or after 90 days without changes if the trip
          has no dates, and never sooner than 30 days after you joined. If you create an account or
          sign in to yours while you're a guest, your place on the trip and your votes become part
          of it.
        </p>
      </>
    ),
  },
  {
    title: "Your choices and rights",
    body: (
      <>
        <p>
          You can see and change your details, delete your account, end sessions, turn off
          notifications and refuse location access. You can ask us for a copy of your data, ask us
          to correct or erase it, or withdraw consent.
        </p>
      </>
    ),
  },
  {
    title: "Age",
    body: (
      <>
        <p>
          TripMate is for people aged 18 or older. If you believe a child has used it, tell us and
          we will delete the data.
        </p>
      </>
    ),
  },
  {
    title: "Questions and complaints",
    body: (
      <>
        <RunBy />
        <p>
          We don't sell your data. Use the contact page to ask about it or to complain. If we don't
          resolve a complaint, you may take it to the Data Protection Board of India, as Indian law
          allows.
        </p>
      </>
    ),
  },
];

export default function PrivacyPolicy() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="December 2026"
      intro="TripMate is run from India by its founders. This explains what we keep, why, and who else gets it. We use it only to run the app you asked for."
      clauses={CLAUSES}
    />
  );
}
