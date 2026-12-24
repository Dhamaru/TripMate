import { LegalPage, type Clause } from "@/components/page/PublicPage";

const CLAUSES: Clause[] = [
  {
    title: "Acceptance of Terms",
    body: (
      <>
        <p>
          By accessing and using TripMate, you accept and agree to be bound by the terms and
          provision of this agreement.
        </p>
      </>
    ),
  },
  {
    title: "Use License",
    body: (
      <>
        <p>
          Permission is granted to temporarily download one copy of the materials (information or
          software) on TripMate's website for personal, non-commercial transitory viewing only.
        </p>
      </>
    ),
  },
  {
    title: "Disclaimer",
    body: (
      <>
        <p>
          The materials on TripMate's website are provided on an 'as is' basis. TripMate makes no
          warranties, expressed or implied, and hereby disclaims and negates all other warranties
          including, without limitation, implied warranties or conditions of merchantability,
          fitness for a particular purpose, or non-infringement of intellectual property or other
          violation of rights.
        </p>
      </>
    ),
  },
  {
    title: "Limitations",
    body: (
      <>
        <p>
          In no event shall TripMate or its suppliers be liable for any damages (including, without
          limitation, damages for loss of data or profit, or due to business interruption) arising
          out of the use or inability to use the materials on TripMate's website.
        </p>
      </>
    ),
  },
  {
    title: "Accuracy of Materials",
    body: (
      <>
        <p>
          The materials appearing on TripMate's website could include technical, typographical, or
          photographic errors. TripMate does not warrant that any of the materials on its website
          are accurate, complete or current.
        </p>
      </>
    ),
  },
  {
    title: "Governing Law",
    body: (
      <>
        <p>
          These terms and conditions are governed by and construed in accordance with the laws and
          you irrevocably submit to the exclusive jurisdiction of the courts in that location.
        </p>
      </>
    ),
  },
];

export default function TermsOfService() {
  return <LegalPage title="Terms of service" updated="December 2025" clauses={CLAUSES} />;
}
