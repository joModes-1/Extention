import type { Metadata } from 'next';
import { LegalPage, Section } from '@/components/LegalPage';
import { COMPANY, operatorIdentity } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Privacy Notice — Villa Code',
  description: 'How Villa Code collects, uses and protects your data, including the source code you submit.'
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Notice"
      intro={`This notice explains what ${COMPANY.legalName} collects when you use ${COMPANY.productName}, why, and what control you have. It covers the source code you submit for analysis, which we treat as confidential.`}
    >
      <Section heading="1. Who is responsible">
        <p>
          {operatorIdentity()} is the data controller for the personal data described here. Contact us at{' '}
          <a href={`mailto:${COMPANY.privacyEmail}`}>{COMPANY.privacyEmail}</a>.
        </p>
      </Section>

      <Section heading="2. What we collect">
        <ul>
          <li>
            <strong>Account data</strong> — email address, name, password hash, and (if you sign in with GitHub) your
            GitHub account identifier.
          </li>
          <li>
            <strong>Source code and repository content</strong> — the files you choose to validate, and metadata such as
            file paths, commit references and diffs, submitted so we can analyse them.
          </li>
          <li>
            <strong>Validation output</strong> — the documentation and findings generated from your code.
          </li>
          <li>
            <strong>Usage and billing data</strong> — plan, credit balance and consumption, request counts, timestamps,
            and payment records (see section 5).
          </li>
          <li>
            <strong>Technical data</strong> — IP address, browser/extension version and error logs, used for security
            and debugging.
          </li>
        </ul>
      </Section>

      <Section heading="3. How we use it">
        <ul>
          <li>To provide the service: running validations and returning results to you.</li>
          <li>To operate your account, apply plan limits, and meter credit usage.</li>
          <li>To take payment and provide invoices and support.</li>
          <li>To secure the service — detecting abuse, fraud and technical faults.</li>
          <li>To comply with legal obligations, including tax and accounting rules.</li>
        </ul>
        <p>
          Our legal bases are performance of our contract with you, our legitimate interests in securing and improving
          the service, and compliance with law. Where we rely on consent, you can withdraw it at any time.
        </p>
      </Section>

      <Section heading="4. Your source code — how it is handled">
        <p>
          Code you submit is transmitted over encrypted connections and processed to produce your validation results.
          It is used <strong>only</strong> to provide the service to you.
        </p>
        <ul>
          <li>
            <strong>We do not use your code to train our own models</strong>, and we do not sell it or share it for
            advertising.
          </li>
          <li>
            To perform the analysis, code is sent to third-party AI model providers acting as our processors under
            contract. We use providers whose terms prohibit training on data submitted through their business APIs.
          </li>
          <li>
            If you supply your own provider API key (&quot;bring your own key&quot;), your code is sent directly to
            that provider under <em>your</em> account and their terms govern that processing.
          </li>
          <li>Validation results are stored in your account so you can revisit them, and are deleted when you delete them or close your account.</li>
        </ul>
      </Section>

      <Section heading="5. Who we share data with">
        <p>We share data only with service providers who help us run the product:</p>
        <ul>
          <li><strong>Payment providers</strong> (Paddle, PesaPal) — to take payment. A payment provider may act as merchant of record, meaning they are the seller for the transaction and handle billing data, tax and invoicing. We do not receive or store your full card details.</li>
          <li><strong>AI model providers</strong> — to perform code analysis, as described above.</li>
          <li><strong>Cloud hosting and database providers</strong> — to run and store the service.</li>
          <li><strong>Email delivery providers</strong> — to send verification and service emails.</li>
          <li><strong>Authorities</strong> — where we are legally required to disclose.</li>
        </ul>
      </Section>

      <Section heading="6. International transfers">
        <p>
          Our providers may process data outside your country. Where required, transfers are covered by appropriate
          safeguards such as Standard Contractual Clauses.
        </p>
      </Section>

      <Section heading="7. Retention">
        <ul>
          <li>Account data — kept while your account is open, then deleted or anonymised.</li>
          <li>Submitted code and validation results — kept until you delete them or close your account.</li>
          <li>Payment and invoice records — kept for as long as tax and accounting law requires (typically 6–7 years).</li>
          <li>Security and error logs — kept for a limited period, then deleted.</li>
        </ul>
      </Section>

      <Section heading="8. Security">
        <p>
          We use encryption in transit, hashed credentials, access controls and scoped API keys. No system is perfectly
          secure, but we work to protect your data and will notify you and any relevant regulator of a breach where the
          law requires it.
        </p>
      </Section>

      <Section heading="9. Your rights">
        <p>
          Depending on where you live, you may have the right to access, correct, delete, export, or restrict the use
          of your personal data, and to object to certain processing. To exercise any of these, email{' '}
          <a href={`mailto:${COMPANY.privacyEmail}`}>{COMPANY.privacyEmail}</a>. You can also complain to your local
          data protection authority.
        </p>
      </Section>

      <Section heading="10. Cookies">
        <p>
          We use cookies that are strictly necessary to keep you signed in and to keep the service secure. We do not
          use advertising cookies.
        </p>
      </Section>

      <Section heading="11. Children">
        <p>The service is not intended for anyone under 18, and we do not knowingly collect their data.</p>
      </Section>

      <Section heading="12. Changes">
        <p>
          We will post any update here and change the date above. If a change materially affects how we use your data,
          we will notify account holders directly.
        </p>
      </Section>
    </LegalPage>
  );
}
