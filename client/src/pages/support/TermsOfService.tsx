import { LegalPage, RunBy, type Clause } from "@/components/page/PublicPage";

// The owner's text.
const CLAUSES: Clause[] = [
  {
    title: "What TripMate is",
    body: (
      <>
        <p>
          TripMate helps you plan trips on your own, with family or with friends. It is run from
          India by its founders. By using it, including joining a trip by invite link, you agree to
          these terms. If you don't agree, please don't use it.
        </p>
      </>
    ),
  },
  {
    title: "Who can use it",
    body: (
      <>
        <p>
          You must be 18 or older. This applies to accounts, guests and people joining by nickname.
        </p>
      </>
    ),
  },
  {
    title: "Your account and invite links",
    body: (
      <>
        <p>
          Keep your password to yourself. You are responsible for what happens under your account.
          Anyone with an invite or share link can see what that link shows, so send it only to
          people you trust. You can reset an invite link, which stops the old one working. You can
          turn off a public share link.
        </p>
      </>
    ),
  },
  {
    title: "Plans, prices and AI answers",
    body: (
      <>
        <p>
          Atlas uses AI and outside data. It can be wrong or out of date. This covers plans, costs,
          opening hours, weather, currency rates, translations, directions and emergency numbers.
          Costs are estimates, not quotes. Check anything important with the hotel, transport
          company or authority before you pay or travel.
        </p>
        <p>
          TripMate does not sell or book travel. Anything you buy elsewhere is between you and that
          seller.
        </p>
      </>
    ),
  },
  {
    title: "Safety",
    body: (
      <>
        <p>
          You decide where you go. Don't rely on TripMate in an emergency; call local emergency
          services. Follow local laws and official travel advice.
        </p>
      </>
    ),
  },
  {
    title: "What you add",
    body: (
      <>
        <p>
          Your notes, journal entries, photos and messages stay yours. You let us store, process and
          show them as needed to run the features you use. Only add what you have the right to
          share, and ask before adding other people's details or photos.
        </p>
      </>
    ),
  },
  {
    title: "What you must not do",
    body: (
      <>
        <ul>
          <li>Break the law, or harass or impersonate anyone.</li>
          <li>Upload harmful, hateful or sexual content.</li>
          <li>Get into other people's trips or accounts.</li>
          <li>Scrape the app, overload it, or get around its limits.</li>
        </ul>
        <p>We may remove content or suspend an account that does this.</p>
      </>
    ),
  },
  {
    title: "Google Maps and other services",
    body: (
      <>
        <p>
          TripMate uses Google Maps features and content, such as place search and photos. By using
          TripMate you are also bound by the{" "}
          <a
            className="link"
            href="https://maps.google.com/help/terms_maps/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google Maps/Google Earth Additional Terms of Service
          </a>{" "}
          and{" "}
          <a
            className="link"
            href="https://policies.google.com/terms"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google's Terms of Service
          </a>
          . Google's handling of data is covered by the{" "}
          <a
            className="link"
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google Privacy Policy
          </a>
          . Photos and maps from others belong to their owners and are credited where shown.
        </p>
      </>
    ),
  },
  {
    title: "Availability and changes",
    body: (
      <>
        <p>
          TripMate is free and still being built. Features can change, have limits or stop. Keep
          your own copy of bookings and documents. We may update these terms; the date above shows
          the latest version.
        </p>
      </>
    ),
  },
  {
    title: "Our responsibility",
    body: (
      <>
        <p>
          TripMate is provided as it is, without promises that it will always work or be accurate.
          As far as the law allows, we are not liable for indirect loss, or for missed bookings,
          extra costs or changed plans from relying on the app. Nothing here removes rights the law
          gives you.
        </p>
      </>
    ),
  },
  {
    title: "Ending your use",
    body: (
      <>
        <p>You can delete your account from your profile at any time.</p>
      </>
    ),
  },
  {
    title: "Law",
    body: (
      <>
        <p>
          Indian law applies. Courts in Vijayawada, India have jurisdiction, subject to any rights
          you have as a consumer.
        </p>
      </>
    ),
  },
  {
    title: "Contact",
    body: (
      <>
        <RunBy />
        <p>Use the contact page for questions or complaints.</p>
      </>
    ),
  },
];

export default function TermsOfService() {
  return <LegalPage title="Terms of service" updated="December 2026" clauses={CLAUSES} />;
}
