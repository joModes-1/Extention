import type { Metadata } from 'next';
import { LegalPage, Section } from '@/components/LegalPage';
import { COMPANY, operatorIdentity } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Terms of Service — Villa Code',
  description: 'The terms governing use of the Villa Code AI code validation service.'
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro={`These terms form a binding agreement between you and ${COMPANY.legalName} ("we", "us"), the provider of ${COMPANY.productName}. By creating an account, installing our extension, or purchasing a plan, you agree to them.`}
    >
      <Section heading="1. Who we are">
        <p>
          {COMPANY.productName} is operated by {operatorIdentity()}. You can reach us at{' '}
          <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
        </p>
      </Section>

      <Section heading="2. The service">
        <p>
          {COMPANY.productName} analyses source code you submit and returns documentation, findings and suggested
          fixes. Analysis is produced by automated systems, including third-party large language models.
        </p>
        <p>
          <strong>Findings are advisory, not a guarantee.</strong> Automated analysis can miss real defects and can
          report issues that are not real. You remain responsible for reviewing, testing and deciding whether to act
          on any output. Do not rely on {COMPANY.productName} as your only check on security-critical or
          safety-critical code.
        </p>
      </Section>

      <Section heading="3. Accounts">
        <ul>
          <li>You must give accurate registration details and keep your credentials secure.</li>
          <li>You are responsible for everything done through your account, including by your team members.</li>
          <li>You must be legally able to enter into this agreement, and be at least 18 years old.</li>
          <li>We may suspend or close accounts that breach these terms or are used unlawfully.</li>
        </ul>
      </Section>

      <Section heading="4. Your code and your rights">
        <p>
          You keep all ownership of the code and content you submit. You grant us only the limited licence needed to
          transmit, process and analyse it in order to provide the service to you. How that data is handled is
          described in our <a href="/privacy">Privacy Notice</a>.
        </p>
        <p>
          You confirm you have the right to submit the code you send us, and that doing so does not breach any
          third-party rights, licence terms, or confidentiality obligation you are under.
        </p>
      </Section>

      <Section heading="5. Acceptable use">
        <p>You must not:</p>
        <ul>
          <li>use the service to build or improve a competing code-analysis product;</li>
          <li>resell, sublicense or share access outside the seats included in your plan;</li>
          <li>attempt to circumvent usage limits, credit accounting, or billing;</li>
          <li>submit malware, or use the service to develop malware or to attack systems you do not own or have permission to test;</li>
          <li>probe, overload, or reverse-engineer our infrastructure.</li>
        </ul>
      </Section>

      <Section heading="6. Plans, credits and billing">
        <ul>
          <li>Paid plans are billed in advance on a recurring basis until cancelled.</li>
          <li>Prices are shown before purchase and may change; we will give notice before a change affects a renewal.</li>
          <li>Plans include a monthly credit allowance. Deep validation runs may additionally draw on a prepaid credit balance, which is consumed as work is performed.</li>
          <li>You can cancel at any time from your account. Cancellation stops future renewals; you keep access until the end of the period you have already paid for.</li>
          <li>Refunds are governed by our <a href="/refund-policy">Refund Policy</a>.</li>
        </ul>
        <p>
          Our order process and payments are handled by our payment providers, who may act as merchant of record for
          your purchase. Their terms apply to the payment transaction itself.
        </p>
      </Section>

      <Section heading="7. Availability">
        <p>
          We work to keep the service available but do not guarantee uninterrupted access. We may change, suspend or
          discontinue features, and will give reasonable notice of material changes that reduce what a paid plan
          provides. Planned maintenance and third-party provider outages may cause downtime.
        </p>
      </Section>

      <Section heading="8. Our intellectual property">
        <p>
          We retain all rights in {COMPANY.productName} itself — the software, models, prompts, interfaces and
          documentation. These terms grant you a limited, non-exclusive, non-transferable right to use the service
          while your account is in good standing, and nothing more.
        </p>
      </Section>

      <Section heading="9. Disclaimers and liability">
        <p>
          To the fullest extent the law allows, the service is provided &quot;as is&quot; and we disclaim all implied
          warranties, including fitness for a particular purpose and non-infringement.
        </p>
        <p>
          We are not liable for indirect or consequential loss, lost profits, lost revenue, or lost or corrupted data.
          Our total liability for any claim is limited to the amount you paid us in the twelve months before the
          event giving rise to the claim.
        </p>
        <p>Nothing here excludes liability that cannot lawfully be excluded, including for fraud.</p>
      </Section>

      <Section heading="10. Termination">
        <p>
          You may stop using the service and close your account at any time. We may suspend or terminate access if you
          materially breach these terms, or if required by law. On termination your right to use the service ends; the
          sections that by their nature should survive (ownership, disclaimers, liability) continue to apply.
        </p>
      </Section>

      <Section heading="11. Changes to these terms">
        <p>
          We may update these terms. If a change is material we will notify account holders by email or in-product
          before it takes effect. Continuing to use the service after that date means you accept the new terms.
        </p>
      </Section>

      <Section heading="12. Governing law">
        <p>
          These terms are governed by the laws of {COMPANY.jurisdiction}, and its courts have exclusive jurisdiction,
          without affecting any mandatory consumer protections you have where you live.
        </p>
      </Section>

      <Section heading="13. Contact">
        <p>
          Questions about these terms: <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>. Our
          postal address is available on request.
        </p>
      </Section>
    </LegalPage>
  );
}
