import React from 'react';
import { Link } from 'react-router-dom';

const TOC = [
  ['the-service', 'The service'],
  ['eligibility', 'Eligibility'],
  ['accounts', 'Accounts and security'],
  ['credits', 'Credits and payments'],
  ['acceptable-use', 'Acceptable use'],
  ['your-content', 'Your content'],
  ['ai-output', 'AI output'],
  ['third-parties', 'Third-party sites and employers'],
  ['intellectual-property', 'Intellectual property'],
  ['termination', 'Termination'],
  ['disclaimers', 'Disclaimers'],
  ['liability', 'Limitation of liability'],
  ['indemnity', 'Indemnity'],
  ['disputes', 'Disputes and governing law'],
  ['changes', 'Changes to these terms'],
  ['contact', 'Contact'],
];

export default function Terms() {
  return (
    <div className="container legal-page">
      <h1>Terms of Service</h1>
      <p className="legal-updated">Last updated: December 13, 2026</p>
      <p>
        These Terms of Service (“Terms”) are an agreement between you and Jobfinda AI for the
        Jobfinda AI website and service at https://jobfinda.app (the “Service”). Jobfinda AI is an
        AI job-search agent operated in the United States. “Jobfinda AI,” “we,” “us,” and “our”
        mean Jobfinda AI.
      </p>
      <p>
        The <Link to="/privacy">Privacy Policy</Link> explains how we handle personal information
        and is part of these Terms. If the Privacy Policy and these Terms differ on a privacy
        question, the Privacy Policy controls for that question.
      </p>
      <p>
        By creating an account or using the Service, you agree to these Terms. If you do not
        agree, do not use the Service.
      </p>

      <nav className="card legal-toc" aria-label="Table of contents">
        <p className="legal-toc-label">On this page</p>
        <ol>
          {TOC.map(([id, label]) => (
            <li key={id}><a href={`#${id}`}>{label}</a></li>
          ))}
        </ol>
      </nav>

      <article className="card legal-body">
        <section>
          <h2 id="the-service">The service</h2>
          <p>Jobfinda AI helps you search for jobs and prepare applications. The Service:</p>
          <ul>
            <li>finds jobs from public sources, including job boards and company applicant-tracking systems such as Greenhouse, Lever, and Ashby;</li>
            <li>tailors resumes and cover letters with AI;</li>
            <li>prepares application packets; and</li>
            <li>submits an application on your behalf only after you approve that application in the app.</li>
          </ul>
          <p>
            When you approve an application, the Service may fill the employer’s application form
            with an automated browser. Jobfinda AI never asks for, and does not store, passwords
            for LinkedIn, Indeed, or other job boards.
          </p>
          <p>
            You are responsible for the accuracy of your profile, documents, and answers. When a
            question calls for a legal or eligibility answer, the agent asks you. It does not
            guess those answers.
          </p>
          <p>
            Jobfinda AI does not guarantee interviews, offers, or jobs. Each employer’s own terms
            apply to that employer’s application process.
          </p>
        </section>

        <section>
          <h2 id="eligibility">Eligibility</h2>
          <p>
            You must be at least 18 years old to use the Service. The Service is not directed at
            children. By creating an account, you confirm that you are at least 18 and able to
            enter into these Terms.
          </p>
          <p>
            The Service is operated in the United States and is meant for people in the United
            States.
          </p>
        </section>

        <section>
          <h2 id="accounts">Accounts and security</h2>
          <p>
            To create an account you provide your name, email address, and a password. Keep your
            password confidential. You are responsible for activity under your account.
          </p>
          <p>
            Tell us at <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> if you believe
            someone is using your account without permission. We may send a security alert when a
            sign-in looks new. Account and security emails are part of the Service.
          </p>
          <p>
            You can close your account in the Service. What happens to your information after you
            close it is described in the <Link to="/privacy">Privacy Policy</Link>.
          </p>
        </section>

        <section>
          <h2 id="credits">Credits and payments</h2>
          <p>New accounts receive 15 free credits. Each submitted application uses 5 credits.</p>
          <p>
            You can buy additional credits through Stripe. The price is the price shown in the
            Service at checkout. Stripe processes the payment. Jobfinda AI does not store your
            card number.
          </p>
          <ul>
            <li>Used credits are non-refundable.</li>
            <li>Unused purchased credits are refundable within 14 days of purchase. Email <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> to request that refund.</li>
            <li>Credits have no cash value.</li>
            <li>Credits are not transferable.</li>
          </ul>
          <p>
            Credits are a way to use paid features of the Service. They are not a bank balance,
            stored value, or property you can sell.
          </p>
        </section>

        <section>
          <h2 id="acceptable-use">Acceptable use</h2>
          <p>You agree that you will not:</p>
          <ul>
            <li>scrape, crawl, or harvest the Service, its accounts, or its data, or bypass limits on access (using the job-search features we provide is allowed);</li>
            <li>abuse the Service, including by probing, disrupting, or overloading it, attempting to break its security, or accessing an account that is not yours;</li>
            <li>give false information in your profile, resume, answers, or applications;</li>
            <li>use the Service for spam applications, including applications you have not reviewed and approved, applications that misrepresent you, or applications sent to harass an employer or overwhelm an employer’s systems;</li>
            <li>submit an application through the Service that you have not approved in the app; or</li>
            <li>use the Service for any unlawful purpose.</li>
          </ul>
          <p>
            We may refuse, pause, or stop an application that would violate these Terms. Credits
            are charged for a submitted application as described above.
          </p>
        </section>

        <section>
          <h2 id="your-content">Your content</h2>
          <p>
            You keep ownership of the profile, resume, cover letters, job preferences, application
            answers, chat messages, and other material you submit (“Your Content”).
          </p>
          <p>
            You give Jobfinda AI a limited license to host, store, reproduce, display back to you,
            and process Your Content, including tailoring it with AI, only as needed to operate
            the Service for you. After you approve an application in the app, that license also
            lets us transmit the approved application data to the employer and the employer’s
            applicant-tracking system, and fill the employer’s form with an automated browser.
          </p>
          <p>
            This license is non-exclusive and lasts only while we need Your Content to operate the
            Service and to keep the records described in the Privacy Policy. It does not let us
            sell Your Content or use it for advertising.
          </p>
          <p>
            You are responsible for Your Content. You confirm that you have the rights needed to
            provide it and to let us use it as these Terms describe.
          </p>
        </section>

        <section>
          <h2 id="ai-output">AI output</h2>
          <p>
            The Service uses AI for chat and to tailor resumes and cover letters. AI output can be
            incomplete, out of date, or wrong. You must review the application packet before you
            approve it. You are responsible for what you approve and for what is submitted after
            you approve it.
          </p>
          <p>
            The agent asks you for legal and eligibility answers. Do not treat AI output as legal,
            employment, or other professional advice. Jobfinda AI does not guarantee that an
            employer will receive, review, or respond to an application, and does not guarantee an
            interview, an offer, or a job.
          </p>
        </section>

        <section>
          <h2 id="third-parties">Third-party sites and employers</h2>
          <p>
            Job listings come from public sources, including job boards and company
            applicant-tracking systems such as Greenhouse, Lever, and Ashby. Those sites and
            systems, and the employers who use them, are third parties. Jobfinda AI does not
            control them.
          </p>
          <p>
            Their terms, availability, and privacy practices are their own. You are responsible
            for complying with the terms of each employer and each site you use. A listing can be
            incomplete or withdrawn. An application can fail, be rejected, or be handled under the
            employer’s own process.
          </p>
          <p>
            Jobfinda AI is not your employer and is not a party to your relationship with an
            employer. We never ask for or store your password for LinkedIn, Indeed, or any other
            job board.
          </p>
        </section>

        <section>
          <h2 id="intellectual-property">Intellectual property</h2>
          <p>
            The Service, including its software, design, and the Jobfinda AI name and logo, is
            protected by intellectual property laws. These Terms do not transfer that ownership to
            you. You receive only a personal, limited, revocable right to use the Service while
            your account is open and you follow these Terms.
          </p>
          <p>
            You may not copy, modify, distribute, or create derivative works of the Service except
            as these Terms allow or as the law expressly permits.
          </p>
        </section>

        <section>
          <h2 id="termination">Termination</h2>
          <p>
            You may stop using the Service and close your account at any time.
          </p>
          <p>
            We may suspend or close an account, or stop providing the Service, if you violate
            these Terms, if we need to do so to comply with law, or if we reasonably believe it is
            needed to prevent fraud, abuse, or harm. Where it is reasonable and the law allows, we
            will email the address on the account if we suspend or close it.
          </p>
          <p>
            Closing an account does not change the credit rules. Used credits are non-refundable.
            Unused purchased credits remain refundable within 14 days of purchase if you email
            support@jobfinda.app.
          </p>
          <p>
            Credits and refunds, the license for information we are still allowed to keep,
            disclaimers, limitation of liability, indemnity, and disputes stay in effect after
            your account ends.
          </p>
        </section>

        <section>
          <h2 id="disclaimers">Disclaimers</h2>
          <p>
            The Service is provided “as is” and “as available.” To the fullest extent permitted by
            law, Jobfinda AI disclaims all warranties, whether express, implied, or statutory,
            including warranties of merchantability, fitness for a particular purpose, title, and
            non-infringement.
          </p>
          <p>
            We do not warrant that the Service will be uninterrupted, error-free, or secure; that
            job listings are complete or current; that AI output is accurate; that an application
            will be delivered or considered; or that you will receive an interview, an offer, or a
            job. Employers’ own terms apply.
          </p>
          <p>
            Some states do not allow certain disclaimers. In those states, the disclaimers in this
            section apply only to the extent the law allows.
          </p>
        </section>

        <section>
          <h2 id="liability">Limitation of liability</h2>
          <p>
            To the fullest extent permitted by law, Jobfinda AI will not be liable for indirect,
            incidental, special, consequential, exemplary, or punitive damages, or for lost
            profits, data, goodwill, or job opportunities, whether or not we knew they were
            possible.
          </p>
          <p>
            Jobfinda AI’s total liability for any claim arising out of the Service or these Terms
            will not exceed the greater of (a) the amounts you paid Jobfinda AI for the Service in
            the 12 months before the claim arose or (b) one hundred U.S. dollars ($100).
          </p>
          <p>
            These limits apply to every legal theory. They do not apply where the law does not
            allow a limit, including liability for fraud or for harm the law says cannot be
            limited. Some states do not allow certain limits, so some of this section may not
            apply to you.
          </p>
        </section>

        <section>
          <h2 id="indemnity">Indemnity</h2>
          <p>
            You will indemnify and hold harmless Jobfinda AI from claims, damages, losses, and
            reasonable expenses (including reasonable attorneys’ fees) arising out of Your Content,
            an application you approve, information you provide, your misuse of the Service, or
            your violation of these Terms or of a third party’s rights or terms, including an
            employer’s or a job board’s terms.
          </p>
        </section>

        <section>
          <h2 id="disputes">Disputes and governing law</h2>
          <p>
            Before either you or Jobfinda AI files a lawsuit, the party raising the dispute will
            email <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> with a short
            description of the dispute and the outcome they want. Both sides will try to resolve
            it informally. If it is not resolved within 30 days after that email, either party may
            file a lawsuit.
          </p>
          <p>
            Either party may go to court before those 30 days end to ask for an order that stops
            ongoing misuse of the Service or that protects the security of an account. There is no
            mandatory arbitration. These Terms do not require you to arbitrate a claim.
          </p>
          <p>
            These Terms are governed by the laws of the State of Indiana, USA, without regard to
            conflict-of-law rules. You and Jobfinda AI agree that the state courts of Indiana and
            the federal courts located in Indiana are the exclusive venue for a lawsuit arising
            out of these Terms or the Service, and each party consents to personal jurisdiction in
            those courts.
          </p>
          <p>
            Nothing in these Terms takes away a right that applicable law says cannot be waived.
          </p>
        </section>

        <section>
          <h2 id="changes">Changes to these terms</h2>
          <p>
            We may update these Terms. We will post the updated Terms on this page and change the
            “Last updated” date. If a change is material, we will notify you before it takes
            effect, by email to the address on your account or by a notice in the Service.
          </p>
          <p>
            If you keep using the Service after the updated Terms take effect, you agree to them.
            If you do not agree, stop using the Service and close your account.
          </p>
        </section>

        <section>
          <h2 id="contact">Contact</h2>
          <p>
            Legal notices, refund requests, and support: <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>.
          </p>
          <p>
            Transactional email, such as account and security messages, is sent from
            noreply@jobfinda.app. Send legal notices and support requests to support@jobfinda.app,
            not to the noreply address.
          </p>
          <p>
            Privacy requests go to the same support address. See the <Link to="/privacy">Privacy Policy</Link>.
          </p>
        </section>
      </article>
    </div>
  );
}
