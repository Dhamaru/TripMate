import { Link } from "wouter";
import { LegalPage, type Clause } from "@/components/page/PublicPage";

const CLAUSES: Clause[] = [
  {
    title: "Introduction",
    body: (
      <>
        <p>
          Welcome to TripMate. We respect your privacy and are committed to protecting your personal
          data. This privacy policy will inform you as to how we look after your personal data when
          you visit our website and tell you about your privacy rights and how the law protects you.
        </p>
      </>
    ),
  },
  {
    title: "Data We Collect",
    body: (
      <>
        <p>
          We may collect, use, store and transfer different kinds of personal data about you which
          we have grouped together follows:
        </p>
        <ul>
          <li>
            <strong>Identity Data:</strong> First name, last name, username.
          </li>
          <li>
            <strong>Contact Data:</strong> Email address, telephone number.
          </li>
          <li>
            <strong>Technical Data:</strong> Internet protocol (IP) address, browser type and
            version, time zone setting and location.
          </li>
          <li>
            <strong>Usage Data:</strong> Information about how you use our website, products and
            services.
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "How We Use Your Data",
    body: (
      <>
        <p>
          We will only use your personal data when the law allows us to. Most commonly, we will use
          your personal data in the following circumstances:
        </p>
        <ul>
          <li>To provide the travel planning services you request.</li>
          <li>To manage your account and relationship with us.</li>
          <li>To improve our website, products/services, marketing or customer relationships.</li>
          <li>To personalize your experience and deliver relevant content.</li>
        </ul>
      </>
    ),
  },
  {
    title: "Data Security",
    body: (
      <>
        <p>
          We have put in place appropriate security measures to prevent your personal data from
          being accidentally lost, used, or accessed in an unauthorized way. In addition, we limit
          access to your personal data to those employees, agents, contractors, and other third
          parties who have a business need to know.
        </p>
      </>
    ),
  },
  {
    title: "Third-Party Links",
    body: (
      <>
        <p>
          This website may include links to third-party websites, plug-ins, and applications.
          Clicking on those links or enabling those connections may allow third parties to collect
          or share data about you. We do not control these third-party websites and are not
          responsible for their privacy statements.
        </p>
      </>
    ),
  },
  {
    title: "Contact Us",
    body: (
      <>
        <p>
          If you have any questions about this privacy policy or our privacy practices, please
          contact us via our{" "}
          <Link href="/contact" className="underline">
            feedback form
          </Link>
          .
        </p>
      </>
    ),
  },
];

export default function PrivacyPolicy() {
  return <LegalPage title="Privacy policy" updated="December 2025" clauses={CLAUSES} />;
}
