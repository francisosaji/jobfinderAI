import React from 'react';
import { Link } from 'react-router-dom';

const TOC = [
  ['information-we-collect', 'Information we collect'],
  ['how-we-use', 'How we use information'],
  ['how-we-share', 'How we share information'],
  ['cookies', 'Cookies and local storage'],
  ['sale-and-ads', 'Sale, sharing, and advertising'],
  ['retention', 'How long we keep information'],
  ['security', 'Security'],
  ['your-choices', 'Your choices'],
  ['requests', 'How to make a privacy request'],
  ['california', 'California residents'],
  ['other-states', 'Other US state privacy laws'],
  ['dnt-gpc', 'Do Not Track and Global Privacy Control'],
  ['children', 'Children'],
  ['changes', 'Changes to this policy'],
  ['contact', 'Contact'],
];

export default function Privacy() {
  return (
    <div className="container legal-page">
      <h1>Privacy Policy</h1>
      <p className="legal-updated">Last updated: December 13, 2026</p>
      <p>
        This Privacy Policy describes how Jobfinda AI handles personal information when you use
        the Jobfinda AI website and service at https://jobfinda.app (the “Service”). Jobfinda AI
        is an AI job-search agent operated in the United States. “Jobfinda AI,” “we,” “us,” and
        “our” mean Jobfinda AI.
      </p>
      <p>
        The Service is meant for people in the United States. It is not directed at children. If
        you use the Service, your information is processed in the United States.
      </p>
      <p>
        Questions and privacy requests: <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>.
        See also the <Link to="/terms">Terms of Service</Link>.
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
          <h2 id="information-we-collect">Information we collect</h2>
          <p>We collect the following information:</p>
          <ul>
            <li><strong>Account information.</strong> Your name, email address, and a hash of your password. We store the hash, not the password itself.</li>
            <li><strong>Profile, resume, and cover letters.</strong> The profile you build and the resumes and cover letters you upload or that the Service prepares.</li>
            <li><strong>Job preferences and saved application answers.</strong> Preferences you give us and answers you save for application forms.</li>
            <li><strong>Application history and confirmations.</strong> Records of applications prepared or submitted, and confirmations related to them.</li>
            <li><strong>Chat messages.</strong> Messages you exchange with the AI agent.</li>
            <li><strong>Payment records.</strong> Records of credit purchases. Card details are handled by Stripe. We do not store your card number.</li>
            <li><strong>Email delivery records.</strong> Records related to email we send you.</li>
            <li><strong>Security data.</strong> IP address, browser and device information, hashed device fingerprints used for new sign-in alerts, and session tokens.</li>
            <li><strong>Sign-in storage.</strong> Cookies and local storage needed to keep you signed in.</li>
          </ul>
          <p>
            We do not ask for or store passwords for LinkedIn, Indeed, or other job boards.
          </p>
          <p>
            We collect this information from you, from the browser and device you use to access
            the Service, and from the service providers listed below (for example, payment status
            from Stripe and delivery status from our email provider). Job listings themselves come
            from public sources. Employers and their applicant-tracking systems receive application
            data only when you approve sending it.
          </p>
        </section>

        <section>
          <h2 id="how-we-use">How we use information</h2>
          <p>We use personal information to:</p>
          <ul>
            <li>create and secure your account, including hashing your password and recognizing your session;</li>
            <li>find jobs, tailor resumes and cover letters, prepare application packets, and submit applications you approve in the app;</li>
            <li>carry on the chat with the AI agent, and ask you for legal or eligibility answers instead of guessing them;</li>
            <li>process credit purchases and refunds of unused purchased credits;</li>
            <li>send email about your account and the Service, and keep delivery records;</li>
            <li>send a new sign-in alert when a hashed device fingerprint has not been seen on your account before;</li>
            <li>protect the Service, prevent fraud and abuse, and enforce our <Link to="/terms">Terms of Service</Link>; and</li>
            <li>comply with law.</li>
          </ul>
          <p>
            We do not use your personal information for third-party advertising. AI chat and
            tailoring are sent to the Meta Model API, as described under “How we share information.”
          </p>
        </section>

        <section>
          <h2 id="how-we-share">How we share information</h2>
          <p>
            We share personal information with the service providers below, only so they can
            perform the service they provide to us:
          </p>
          <ul>
            <li>
              <strong>Meta Model API (Muse Spark model, standard mode).</strong> Used for AI chat
              and for tailoring resumes and cover letters. Meta states that, in this mode, content
              is not used to train its models.
            </li>
            <li><strong>Stripe.</strong> Processes credit purchases. Stripe handles card details. We do not store them.</li>
            <li><strong>Mailhostbox.</strong> Sends email for us.</li>
            <li><strong>Hostinger.</strong> Hosts the Service on a virtual private server in the United States.</li>
            <li><strong>Cloudflare.</strong> Provides content delivery and security. Traffic to the Service may pass through Cloudflare.</li>
          </ul>
          <p>
            Employers and their applicant-tracking systems receive the application data you approve
            sending. That can include your resume, cover letter, profile details, and the
            application answers you approved. We may fill the employer’s form with an automated
            browser only after that approval.
          </p>
          <p>
            We may also disclose personal information if we believe in good faith that the law
            requires it, or when it is reasonably necessary to protect the rights, safety, or
            security of you, other people, or Jobfinda AI.
          </p>
          <p>
            We do not ask employers or job boards for your job-board passwords, and we do not
            store those passwords.
          </p>
        </section>

        <section>
          <h2 id="cookies">Cookies and local storage</h2>
          <p>
            We use cookies and local storage that are needed for sign-in, including to store a
            session token so you can stay signed in. We do not use third-party advertising cookies
            or other ad trackers.
          </p>
          <p>
            If you block that storage in your browser, the Service may not be able to keep you
            signed in.
          </p>
        </section>

        <section>
          <h2 id="sale-and-ads">Sale, sharing, and advertising</h2>
          <p>
            We do not sell personal information. We do not share personal information for
            cross-context behavioral advertising. We do not use third-party ad trackers.
          </p>
        </section>

        <section>
          <h2 id="retention">How long we keep information</h2>
          <p>
            We keep account data until you close your account. After you close your account, we
            delete that information within 30 days, except records we keep when the law requires
            it or when we need them for tax or fraud prevention (for example, payment records),
            and except copies in backups that are deleted as those backups roll off.
          </p>
        </section>

        <section>
          <h2 id="security">Security</h2>
          <p>
            We protect personal information with encryption in transit (HTTPS), hashed passwords,
            and least-privilege access for people who operate the Service. Hashed device
            fingerprints are used for new sign-in alerts.
          </p>
          <p>
            No method of transmission or storage is 100% secure. We cannot guarantee absolute
            security. If we discover a breach of personal information, we will notify you and
            regulators as required by law.
          </p>
        </section>

        <section>
          <h2 id="your-choices">Your choices</h2>
          <p>Depending on where you live, you can ask us to:</p>
          <ul>
            <li>access the personal information we have about you;</li>
            <li>correct inaccurate personal information;</li>
            <li>delete personal information;</li>
            <li>provide a portable copy of personal information; and</li>
            <li>opt you out of marketing email.</li>
          </ul>
          <p>
            If we send a marketing email, you can opt out with the unsubscribe link in that email
            or by emailing support@jobfinda.app. We still send security and account emails, such as
            sign-in alerts and messages about your account. Those emails are part of operating the
            Service and are not marketing.
          </p>
          <p>
            You can close your account in the Service. You can also email
            support@jobfinda.app to make a privacy request, including a deletion request.
          </p>
        </section>

        <section>
          <h2 id="requests">How to make a privacy request</h2>
          <p>
            Email <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>. Tell us which
            right you want to use and the email address on your account. You may also use an
            authorized agent where the law allows. If an agent contacts us, we may ask for proof
            that you authorized the agent.
          </p>
          <h3>Verification</h3>
          <p>
            We verify that a request comes from you, or from someone authorized to act for you,
            before we provide, correct, delete, or export personal information. We typically do
            that by confirming control of the email address on the account. We may ask for more
            information if we cannot verify the request that way. If we cannot verify a request,
            we will not fulfill it, and we will tell you that we could not verify it.
          </p>
          <h3>Appeals</h3>
          <p>
            If we deny your request, you may appeal by emailing support@jobfinda.app. Put “Privacy
            appeal” in the subject line, and include the request you want reviewed and why you
            believe the decision should change. We will review the appeal and tell you the result.
            If the law that applies to you lets you contact your state attorney general after an
            appeal, you may do so.
          </p>
          <h3>No discrimination</h3>
          <p>
            We will not deny you the Service, charge you a different price for credits, or provide
            a lower quality of service because you exercised a privacy right. If a feature cannot
            work without information you asked us to delete, we may be unable to provide that
            feature. Closing an account, or deleting information we need to run the account, ends
            or limits the Service for that account. That is not discrimination for exercising a
            privacy right.
          </p>
        </section>

        <section>
          <h2 id="california">California residents</h2>
          <p>
            This section applies to California residents. It supplements the rest of this policy
            and describes rights under the California Consumer Privacy Act, as amended by the
            California Privacy Rights Act (CCPA/CPRA).
          </p>
          <h3>Categories we collect</h3>
          <p>We collect these categories of personal information, for the purposes described in this policy:</p>
          <ul>
            <li><strong>Identifiers</strong>, such as name, email address, IP address, hashed device fingerprint, and session token.</li>
            <li><strong>Customer records</strong>, such as your account and profile.</li>
            <li><strong>Commercial information</strong>, such as payment records for credit purchases. Card details are handled by Stripe and are not stored by us.</li>
            <li><strong>Professional or employment information</strong>, such as your resume, cover letters, job preferences, application answers, and application history.</li>
            <li><strong>Internet or network activity</strong>, such as browser and device information used for sign-in and security.</li>
            <li><strong>Contents of communications you have with the Service</strong>, such as chat messages with the AI agent, and email delivery records for messages we send you.</li>
          </ul>
          <p>
            We do not sell personal information, and we do not share it for cross-context
            behavioral advertising.
          </p>
          <h3>Sensitive personal information</h3>
          <p>
            Your account password is sensitive. We store it only as a hash and use it only to
            authenticate you. If you include other sensitive information in a resume or an
            application answer, we use it only to provide the Service you request, including
            preparing and submitting an application you approve. We do not use sensitive personal
            information to infer characteristics about you for advertising, and we do not sell it.
          </p>
          <p>
            You may ask us to limit our use and disclosure of sensitive personal information. Our
            use is already limited to providing the Service you request. A limit request does not
            turn off a secondary use we do not make. Email support@jobfinda.app and we will confirm
            how we use that information.
          </p>
          <h3>Your California rights</h3>
          <p>You may request to:</p>
          <ul>
            <li>know and access the personal information we have collected about you, including the categories, sources, purposes, and categories of recipients described in this policy;</li>
            <li>delete personal information;</li>
            <li>correct inaccurate personal information;</li>
            <li>receive a portable copy; and</li>
            <li>opt out of sale or sharing of personal information.</li>
          </ul>
          <p>
            We do not sell or share personal information, so there is no sale or sharing to opt
            out of. You may still email support@jobfinda.app and we will confirm that.
          </p>
          <p>
            We will not discriminate against you for exercising these rights. An authorized agent
            may submit a request for you. We will ask for proof of the agent’s authority and we
            will still verify your identity. How to submit a request, how we verify it, and how to
            appeal a denial are described in “How to make a privacy request” above.
          </p>
        </section>

        <section>
          <h2 id="other-states">Other US state privacy laws</h2>
          <p>
            If you live in Virginia, Colorado, Connecticut, Texas, Oregon, or Indiana, you may
            have rights under your state’s consumer privacy law. Those laws include the Virginia
            Consumer Data Protection Act, the Colorado Privacy Act, the Connecticut Data Privacy
            Act, the Texas Data Privacy and Security Act, the Oregon Consumer Privacy Act, and
            Indiana’s consumer data protection act (effective 2026).
          </p>
          <p>Those rights can include the right to:</p>
          <ul>
            <li>access personal data;</li>
            <li>correct personal data;</li>
            <li>delete personal data;</li>
            <li>obtain a portable copy;</li>
            <li>opt out of targeted advertising, the sale of personal data, and profiling in furtherance of decisions that produce legal or similarly significant effects; and</li>
            <li>appeal a denial of your request.</li>
          </ul>
          <p>
            We do not sell personal information. We do not share it for cross-context behavioral
            advertising, and we do not use third-party ad trackers, so we do not use it for
            targeted advertising. We do not make hiring, credit, insurance, housing, or similar
            decisions about you. Employers decide whether to review an application, interview, or
            hire. Because we do not sell personal data or use it for targeted advertising or for
            those decisions, an opt-out does not change a practice we do not engage in. Email
            support@jobfinda.app and we will confirm that.
          </p>
          <p>
            Send requests and appeals to support@jobfinda.app, as described in “How to make a
            privacy request.” We will verify your request. We will not discriminate against you
            for exercising a privacy right. If we deny an appeal and your state’s law lets you
            contact the attorney general, you may do so.
          </p>
        </section>

        <section>
          <h2 id="dnt-gpc">Do Not Track and Global Privacy Control</h2>
          <p>
            Some browsers send a Do Not Track setting or a Global Privacy Control (GPC) signal.
            GPC is a signal to opt out of the sale of personal information and of sharing it for
            cross-context behavioral advertising.
          </p>
          <p>
            We do not sell personal information and we do not share it for cross-context
            behavioral advertising. Because of that, a GPC signal or a Do Not Track setting does
            not change how Jobfinda AI handles your information beyond the practices in this
            policy. There is no sale or sharing to turn off.
          </p>
        </section>

        <section>
          <h2 id="children">Children</h2>
          <p>
            The Service is not directed at children. You must be at least 18 years old to use it.
            We do not knowingly collect personal information from anyone under 18. If you believe
            we have information from someone under 18, email support@jobfinda.app and we will
            delete it.
          </p>
        </section>

        <section>
          <h2 id="changes">Changes to this policy</h2>
          <p>
            We may update this Privacy Policy. We will post the updated policy on this page and
            change the “Last updated” date. If a change is material, we will notify you before it
            takes effect, by email to the address on your account or by a notice in the Service.
          </p>
        </section>

        <section>
          <h2 id="contact">Contact</h2>
          <p>
            Privacy requests, appeals, legal notices, refunds, and support:{' '}
            <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>.
          </p>
          <p>
            Transactional email is sent from noreply@jobfinda.app. That address is for messages we
            send you. Send privacy requests and other inquiries to support@jobfinda.app.
          </p>
          <p>
            See also the <Link to="/terms">Terms of Service</Link>.
          </p>
        </section>
      </article>
    </div>
  );
}
