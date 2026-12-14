import React from 'react';
import { Link } from 'react-router-dom';

const SECTIONS = [
  {
    id: 'agreement',
    title: 'Agreement to these terms',
    content: (
      <>
        <p>
          These Terms of Service (“Terms”) are a contract between you and Francis Osaji, PhD, MBA, CISM,
          an individual and sole proprietor operating Jobfinda AI. In these Terms, “Jobfinda AI,” “we,” “us,”
          and “our” mean that operator. The Service is offered from the United States, at{' '}
          <a href="https://jobfinda.app">https://jobfinda.app</a>, and is aimed at users in the United States first.
        </p>
        <p>
          By creating an account, or by using the Service, you agree to these Terms and to our{' '}
          <Link to="/privacy">Privacy Policy</Link>. If you do not agree, do not use the Service.
          For privacy, legal, and support questions, email{' '}
          <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>.
        </p>
      </>
    ),
  },
  {
    id: 'service',
    title: 'The service',
    content: (
      <>
        <p>Jobfinda AI is an AI job-search agent. The Service:</p>
        <ul>
          <li>finds jobs from public sources, including job boards and company applicant-tracking systems such as Greenhouse, Lever, and Ashby;</li>
          <li>tailors resumes and cover letters with AI;</li>
          <li>prepares application packets; and</li>
          <li>submits an application on your behalf only after you approve that application in the app.</li>
        </ul>
        <p>
          When you approve an application on a company site, the Service may fill that company’s application
          form with an automated browser, using the information you provided and approved.
        </p>
        <p>
          We do not ask for, and we do not store, passwords for LinkedIn, Indeed, or other job boards.
        </p>
        <p>
          You are responsible for the accuracy of your profile and of the answers that go out with an
          application. For legal or eligibility questions, the agent asks you. It does not guess those answers.
          Review each packet before you approve it.
        </p>
        <p>
          We do not guarantee interviews, offers, or jobs. Employers make their own decisions, and each
          employer’s terms apply to that employer’s application process.
        </p>
      </>
    ),
  },
  {
    id: 'eligibility',
    title: 'Eligibility',
    content: (
      <>
        <p>
          You must be at least 18 years old to use the Service. The Service is not directed at children.
          By using the Service, you represent that you are at least 18 and that you are able to enter into
          these Terms.
        </p>
      </>
    ),
  },
  {
    id: 'accounts',
    title: 'Accounts and security',
    content: (
      <>
        <p>
          Give us an accurate name and email address, and keep them up to date. You are responsible for
          keeping your password confidential and for activity under your account. Do not share your account
          or transfer it to someone else.
        </p>
        <p>
          Tell us at <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> if you believe someone
          else has accessed your account. We may send a new sign-in alert, as described in the Privacy Policy.
          Transactional email, including account and security messages, is sent from noreply@jobfinda.app.
          That address is not monitored for support. Write to support@jobfinda.app if you need a reply.
        </p>
        <p>
          You may close your account from Settings. Closing your account is covered in the Termination
          section and in the Privacy Policy.
        </p>
      </>
    ),
  },
  {
    id: 'credits',
    title: 'Credits and payments',
    content: (
      <>
        <p>
          New accounts receive 15 free credits. Each submitted application uses 5 credits. You may buy
          additional credits through Stripe. The price is shown at checkout and on the{' '}
          <Link to="/pricing">Pricing</Link> page.
        </p>
        <p>
          Credits have no cash value. They are not transferable, and they are not a stored-value account
          or a bank balance. Free credits that come with a new account are not a purchase, and they are
          not refundable for cash.
        </p>
        <p>
          Credits that have been used on a submitted application are non-refundable. Unused purchased
          credits are refundable if you email <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>{' '}
          within 14 days of the purchase. If you used part of a purchase, the refund covers only the unused
          purchased credits from that purchase. We do not store your card number. Stripe processes the payment.
        </p>
      </>
    ),
  },
  {
    id: 'your-content',
    title: 'Your content',
    content: (
      <>
        <p>
          You keep ownership of the content you submit, including your profile, resume, cover letters,
          chat messages, and application answers (“Your Content”).
        </p>
        <p>
          You give Jobfinda AI a limited, non-exclusive license to host, copy, process, display, and
          transmit Your Content only as needed to operate, provide, and secure the Service. That includes
          tailoring materials with the AI provider named in the Privacy Policy, and sending an application
          you approve to an employer or to that employer’s applicant-tracking system. The license ends when
          Your Content is deleted, except for copies the Privacy Policy allows us to keep, such as payment
          records and backups that roll off.
        </p>
        <p>
          You represent that you have the rights needed to submit Your Content and to have us send approved
          applications to employers. This license is only to operate the Service. It is not a license to
          sell your content or to use it for advertising.
        </p>
      </>
    ),
  },
  {
    id: 'acceptable-use',
    title: 'Acceptable use',
    content: (
      <>
        <p>You agree not to:</p>
        <ul>
          <li>scrape, harvest, crawl, or mirror the Service, or use bots to pull data from it, other than through the features we provide;</li>
          <li>abuse the Service, including by probing, disrupting, or overloading it, or by trying to access an account, system, or data that is not yours;</li>
          <li>give us, or an employer through the Service, information you know is false, including false qualifications or eligibility answers;</li>
          <li>send spam applications, including applications you do not intend an employer to consider, applications in someone else’s name, or applications that misrepresent who you are;</li>
          <li>use the Service in violation of law, of someone else’s rights, or of an employer’s or job board’s terms; or</li>
          <li>upload malware or other harmful code.</li>
        </ul>
        <p>
          We may suspend or close an account that violates this section. Approving real applications you
          intend employers to consider, including more than one application you review in the app, is allowed.
        </p>
      </>
    ),
  },
  {
    id: 'ai',
    title: 'AI output',
    content: (
      <>
        <p>
          Resumes, cover letters, match notes, and suggested answers are produced with AI. AI output can
          be wrong, incomplete, outdated, or a poor fit for a particular job. It is a draft for you to
          review, not a statement of fact by us, and not legal, immigration, or career advice.
        </p>
        <p>
          You are responsible for reading the packet and correcting it before you approve an application.
          The agent asks you for legal or eligibility answers instead of inventing them. We do not guarantee
          that an employer will receive, open, or favor an application, or that you will get an interview or a job.
        </p>
      </>
    ),
  },
  {
    id: 'third-parties',
    title: 'Third-party sites and employers',
    content: (
      <>
        <p>
          Job listings come from public sources, including job boards and company applicant-tracking systems
          such as Greenhouse, Lever, and Ashby. Those sites, the employers who post jobs, and Stripe are
          independent third parties. Their terms and privacy policies govern their own services. We do not
          control them, and we are not the employer.
        </p>
        <p>
          When you approve an application, you instruct us to send the approved application data to that
          employer and, where the employer uses one, to the employer’s applicant-tracking system. What the
          employer does with that information is up to the employer. A link, form, or listing on the Service
          is not an endorsement of an employer or a job.
        </p>
      </>
    ),
  },
  {
    id: 'ip',
    title: 'Intellectual property',
    content: (
      <>
        <p>
          The Service, including its software, design, and the Jobfinda AI name and logo, belongs to the
          operator. These Terms do not transfer any ownership of the Service to you. You may not copy,
          modify, or exploit the Service except as these Terms allow.
        </p>
        <p>
          If you send us feedback or suggestions, we may use them to operate and improve the Service,
          without an obligation to you. Your Content stays yours, under the license in the Your Content section.
        </p>
      </>
    ),
  },
  {
    id: 'termination',
    title: 'Termination',
    content: (
      <>
        <p>
          You may stop using the Service at any time and close your account from Settings. We may suspend
          or close an account if you violate these Terms, if we need to do so to comply with the law, or
          if we discontinue the Service. If we discontinue the Service, we will notify you by email or in
          the app when we reasonably can.
        </p>
        <p>
          Closing an account does not refund credits that were already used. Unused purchased credits follow
          the 14-day refund rule in the Credits and payments section. The Privacy Policy explains what we
          delete, and what we keep, after you close your account.
        </p>
        <p>
          Sections that by their nature should continue — including credits already used, your content
          license for copies we are allowed to keep, intellectual property, disclaimers, limitation of
          liability, indemnity, and dispute resolution — survive termination.
        </p>
      </>
    ),
  },
  {
    id: 'disclaimers',
    title: 'Disclaimers',
    content: (
      <>
        <div className="legal-callout">
          <p>
            The Service is provided “as is” and “as available.” To the fullest extent permitted by law,
            we disclaim all warranties, whether express or implied, including warranties of merchantability,
            fitness for a particular purpose, and non-infringement.
          </p>
          <p>
            We do not warrant that the Service will be uninterrupted, secure, or error-free; that AI output
            will be accurate or complete; that an application will be delivered or reviewed; or that you
            will receive an interview, an offer, or a job.
          </p>
        </div>
      </>
    ),
  },
  {
    id: 'liability',
    title: 'Limitation of liability',
    content: (
      <>
        <div className="legal-callout">
          <p>
            To the fullest extent permitted by law, Jobfinda AI will not be liable for indirect, incidental,
            special, consequential, exemplary, or punitive damages, or for lost profits, lost data, lost
            goodwill, or lost employment opportunities, whether or not we knew they were possible.
          </p>
          <p>
            To the fullest extent permitted by law, Jobfinda AI’s total liability for all claims arising
            out of the Service or these Terms is limited to the greater of (a) the amounts you paid us for
            the Service during the twelve (12) months before the claim arose or (b) one hundred U.S. dollars
            (US $100).
          </p>
          <p>
            These limits apply to any theory of liability, including contract, tort, and statute. They do
            not apply where the law does not allow them, including liability that cannot legally be limited.
          </p>
        </div>
      </>
    ),
  },
  {
    id: 'indemnity',
    title: 'Indemnity',
    content: (
      <>
        <p>
          You will indemnify and hold harmless Francis Osaji, operating as Jobfinda AI, from claims,
          damages, losses, and reasonable expenses (including reasonable attorneys’ fees) arising out of
          Your Content, an application you approve, your misuse of the Service, your violation of these
          Terms, or your violation of a third party’s rights or terms, including an employer’s or a job
          board’s terms.
        </p>
        <p>
          We will notify you of a claim we become aware of that is covered by this section. You may not
          settle a claim in a way that admits fault on our behalf or imposes an obligation on us, unless
          we agree in writing. This indemnity does not require you to indemnify us for our own fraud or
          willful misconduct.
        </p>
      </>
    ),
  },
  {
    id: 'disputes',
    title: 'Dispute resolution and governing law',
    content: (
      <>
        <p>
          Before either of us files a lawsuit, we will try to resolve the dispute informally. Email{' '}
          <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> with a short description of the
          dispute and what you are asking for, and allow a reasonable time for a response. If the dispute
          is not resolved that way, either of us may file a lawsuit.
        </p>
        <p>
          These Terms do not require arbitration. They do not take away your right to go to court.
        </p>
        <p>
          The laws of the State of Indiana, USA, govern these Terms and the Service, without regard to
          conflict-of-law rules. The agreed venue is the state or federal courts located in Indiana. You
          consent to personal jurisdiction in those courts.
        </p>
      </>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to these terms',
    content: (
      <>
        <p>
          We may update these Terms. When we make a material change, we will change the “Last updated”
          date at the top of this page and give you notice by email to the address on your account, or by
          a notice in the app, before the change takes effect.
        </p>
        <p>
          If you keep using the Service after the update takes effect, you agree to the updated Terms.
          If you do not agree, close your account and stop using the Service.
        </p>
      </>
    ),
  },
  {
    id: 'other',
    title: 'Other terms',
    content: (
      <>
        <p>
          These Terms and the Privacy Policy are the entire agreement between you and us about the Service.
          If a court holds part of these Terms unenforceable, the rest stays in effect. A delay in enforcing
          a right is not a waiver of that right.
        </p>
        <p>
          You may not assign these Terms. We may assign them as part of operating the Service, including
          to a successor operator, and we will notify you by email if the operator of your account changes.
          Headings are for convenience only.
        </p>
      </>
    ),
  },
  {
    id: 'contact',
    title: 'Contact',
    content: (
      <>
        <p>
          Jobfinda AI<br />
          Francis Osaji, PhD, MBA, CISM<br />
          United States<br />
          <a href="https://jobfinda.app">https://jobfinda.app</a>
        </p>
        <p>
          Privacy, legal, and support: <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>.
          Transactional email is sent from noreply@jobfinda.app.
        </p>
        <p>
          See also the <Link to="/privacy">Privacy Policy</Link>.
        </p>
      </>
    ),
  },
];

export default function Terms() {
  return (
    <div className="container legal-page">
      <h1>Terms of Service</h1>
      <p className="small muted legal-kicker">Last updated: December 13, 2026</p>
      <p className="lede">
        These terms explain what Jobfinda AI does, how credits work, and the rules for using the service.
        They are written for users in the United States.
      </p>
      <nav className="legal-toc card" aria-label="Table of contents">
        <h2>On this page</h2>
        <ol>
          {SECTIONS.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`}>{section.title}</a>
            </li>
          ))}
        </ol>
      </nav>
      <article className="card legal-body">
        {SECTIONS.map((section, index) => (
          <section key={section.id} id={section.id}>
            <h2>{index + 1}. {section.title}</h2>
            {section.content}
          </section>
        ))}
      </article>
    </div>
  );
}
