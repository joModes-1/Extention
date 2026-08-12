import type { Metadata } from 'next';
import { LegalPage, Section } from '@/components/LegalPage';
import { COMPANY } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Refund Policy — Villa Code',
  description: 'When you can get a refund for a Villa Code subscription or credit purchase, and how to request one.'
};

export default function RefundPolicyPage() {
  return (
    <LegalPage
      title="Refund Policy"
      intro={`We want you to only pay for something that works for you. This policy explains when we refund a ${COMPANY.productName} purchase and how to ask for one.`}
    >
      <Section heading="1. Try before you pay">
        <p>
          {COMPANY.productName} has a free plan with a monthly credit allowance. We encourage you to validate a real
          project on the free plan before subscribing, so you know what the output looks like on your own code.
        </p>
      </Section>

      <Section heading="2. 14-day refund on subscriptions">
        <p>
          If you are not satisfied with a paid plan, contact us within <strong>14 days</strong> of the charge and we
          will refund it in full. This applies to your first purchase of a plan and to any renewal you tell us about
          within 14 days of it being taken.
        </p>
        <p>
          We may decline a refund where the account shows unusually heavy use in the period — for example, running a
          large volume of deep validations and then requesting the money back. We look at genuine use, not a fixed
          threshold, and we will explain our reasoning if we decline.
        </p>
      </Section>

      <Section heading="3. Prepaid validation credit">
        <p>
          Deep validation runs consume prepaid credit as the work is performed, and that work costs us money at the
          moment it runs. So:
        </p>
        <ul>
          <li><strong>Unused credit</strong> can be refunded within 14 days of purchase.</li>
          <li><strong>Credit already consumed</strong> by completed validations is not refundable.</li>
          <li>
            If a validation fails through our fault — it errors out, or returns nothing usable — we will restore the
            credit it consumed. Tell us and we will fix it; you should not pay for a run that did not deliver.
          </li>
        </ul>
      </Section>

      <Section heading="4. Cancelling">
        <p>
          You can cancel at any time from your account&apos;s plan page. Cancelling stops future renewals — it is not
          itself a refund request. You keep access until the end of the period you have already paid for, and you are
          not charged again after that.
        </p>
      </Section>

      <Section heading="5. Duplicate and incorrect charges">
        <p>
          We refund duplicate charges, charges after a valid cancellation, and any amount charged that does not match
          the price shown at checkout — in full, and without a time limit. Contact us and we will correct it.
        </p>
      </Section>

      <Section heading="6. Your statutory rights">
        <p>
          Nothing in this policy limits rights you have under consumer law where you live, including any statutory
          right of withdrawal. Where local law gives you a stronger right than this policy, that law applies.
        </p>
      </Section>

      <Section heading="7. How to request a refund">
        <p>
          Email <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> from the address on your account,
          with the date and amount of the charge (or the order/invoice reference). You do not need to give a reason,
          though feedback helps us improve.
        </p>
        <p>
          We aim to respond within 2 business days. Approved refunds are returned to the original payment method,
          typically within 5–10 business days depending on your bank.
        </p>
        <p>
          Payments are processed by our payment provider, which may be the merchant of record for your purchase — so
          the refund may appear on your statement under their name. You can also raise a billing query directly with
          the provider named on your receipt.
        </p>
      </Section>
    </LegalPage>
  );
}
