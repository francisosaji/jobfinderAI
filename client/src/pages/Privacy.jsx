import React from 'react';
import { Link } from 'react-router-dom';

const SECTIONS = [
  {
    id: 'who',
    title: 'Who we are',
    content: (
      <>
        <p>
          Jobfinda AI is an AI job-search agent at <a href="https://jobfinda.app">https://jobfinda.app</a>.
          It is operated in the United States first by Francis Osaji, PhD, MBA, CISM, an individual and
          sole proprietor. In this policy, “Jobfinda AI,” “we,” “us,” and “our” mean that operator.
        </p>
        <p>
          This policy describes how we handle personal information when you use the Service. The Service
          is operated in the United States, and your information is processed in the United States. Our{' '}
          <Link to="/terms">Terms of Service</Link> govern your use of the Service.
        </p>
        <p>
          Privacy requests and questions: <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>.
          Transactional email is sent from noreply@jobfinda.app. Please do not send privacy requests to
          the no-reply address. It is not monitored for replies.
        </p>
      </>
    ),
  },
  {
    id: 'collect',
    title: 'Information we collect',
    content: (
      <>
        <p>We collect the following information:</p>
        <ul>
          <li>
            <strong>Account information.</strong> Your name, email address, and password. We store the
            password only as a hash, not in plain text.
          </li>
          <li>
            <strong>Profile.</strong> The profile you save for your job search.
          </li>
          <li>
            <strong>Resume and cover letters.</strong> Documents and text you upload, paste, or ask the
            agent to draft.
          </li>
          <li>
            <strong>Job preferences and saved application answers.</strong> Including answers you give
            when the agent asks a legal or eligibility question. The agent asks you those questions. It
            does not guess them.
          </li>
          <li>
            <strong>Application history and confirmations.</strong> Jobs you choose, packets that are
            prepared, and records of applications submitted after you approve them.
          </li>
          <li>
            <strong>Chat messages</strong> with the AI agent.
          </li>
          <li>
            <strong>Payment records.</strong> Credit purchases and related transaction records. Card
            details are handled by Stripe. We do not store your card number.
          </li>
          <li>
            <strong>Email delivery records</strong> for messages we send about your account.
          </li>
          <li>
            <strong>Security data.</strong> IP address, browser and device information, hashed device
            fingerprints used for new sign-in alerts, and session tokens.
          </li>
          <li>
            <strong>Cookies and local storage</strong> needed to sign you in. Before you have an account,
            local storage may also hold guest job-search information, such as chat messages and preferences,
            until you sign up or log in. That information is then added to your account.
          </li>
        </ul>
        <p>
          We do not ask for, and we do not store, passwords for LinkedIn, Indeed, or other job boards.
          We do not use third-party advertising trackers.
        </p>
      </>
    ),
  },
  {
    id: 'use',
    title: 'How we use information',
    content: (
      <>
        <p>We use personal information to:</p>
        <ul>
          <li>find jobs from public sources, tailor resumes and cover letters, prepare application packets, and submit applications only after you approve them in the app;</li>
          <li>fill a company application form with an automated browser when you have approved that application;</li>
          <li>create and secure your account, including sign-in and new sign-in alerts;</li>
          <li>track credits and process purchases;</li>
          <li>send transactional email from noreply@jobfinda.app, including account and security messages such as address verification and password reset;</li>
          <li>respond when you email support@jobfinda.app; and</li>
          <li>prevent fraud and abuse, protect the Service, and comply with law.</li>
        </ul>
        <p>
          We do not use personal information for cross-context behavioral advertising. We do not sell it.
          Ranking jobs and drafting application materials is part of providing the Service you asked for.
          We do not make hiring decisions. Employers do.
        </p>
      </>
    ),
  },
  {
    id: 'disclose',
    title: 'How we disclose information',
    content: (
      <>
        <p>
          We do not sell personal information. We do not share it for cross-context behavioral advertising.
          We disclose it only as described here.
        </p>
        <h3>Service providers</h3>
        <p>These providers process information so we can operate the Service:</p>
        <ul>
          <li>
            <strong>Meta Model API</strong> (Muse Spark model, standard mode) for AI chat and tailoring.
            Meta states that, in standard mode, content is not used to train its models.
          </li>
          <li>
            <strong>Stripe</strong> for payments. Stripe handles card details. We do not store your card number.
          </li>
          <li>
            <strong>Mailhostbox</strong> for sending email.
          </li>
          <li>
            <strong>Hostinger</strong> for virtual private server hosting in the United States.
          </li>
          <li>
            <strong>Cloudflare</strong> for content delivery and security.
          </li>
        </ul>
        <h3>Employers and applicant-tracking systems</h3>
        <p>
          When you approve an application, we send the application data you approved to that employer and,
          where the employer uses one, to the employer’s applicant-tracking system (such as Greenhouse,
          Lever, or Ashby). The employer’s own terms and privacy policy then apply. We do not control the employer.
        </p>
        <h3>Legal and safety</h3>
        <p>
          We may disclose information if the law requires it, or if we reasonably believe disclosure is
          needed to protect the rights, safety, and integrity of users, the public, or the Service,
          including to prevent fraud. If the operator of the Service changes, we may transfer account
          information as part of that change and we will notify you by email.
        </p>
      </>
    ),
  },
  {
    id: 'cookies',
    title: 'Cookies and local storage',
    content: (
      <>
        <p>
          We use cookies and local storage that are needed to sign you in and keep your session, and to
          hold guest job-search information until it is added to an account. We do not use third-party
          advertising cookies or ad trackers.
        </p>
        <p>
          You can control cookies in your browser. If you block the cookies or storage the Service needs
          for sign-in, you may not stay logged in.
        </p>
      </>
    ),
  },
  {
    id: 'ai',
    title: 'AI processing',
    content: (
      <>
        <p>
          Chat messages, profile details, resumes, cover letters, and related application text are sent
          to the Meta Model API so the agent can reply and tailor materials. We use the Muse Spark model
          in standard mode. Meta states that content submitted in standard mode is not used to train its
          models. We rely on that statement from Meta. We use the model’s output to provide the Service.
        </p>
        <p>
          AI output can be wrong. The <Link to="/terms">Terms of Service</Link> explain that you review
          a packet before you approve an application, and that the agent asks you rather than guessing
          legal or eligibility answers.
        </p>
      </>
    ),
  },
  {
    id: 'payments',
    title: 'Payments',
    content: (
      <>
        <p>
          Credit purchases are processed by Stripe. We receive payment records, such as the fact of a
          purchase and the credits added to your account. We do not store your card number, expiration
          date, or card security code. Stripe’s own terms and privacy policy apply to the payment.
        </p>
        <p>
          New accounts receive 15 free credits. Each submitted application uses 5 credits. Used credits
          are non-refundable. Unused purchased credits are refundable within 14 days of purchase if you
          email <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>. Credits have no cash value
          and are not transferable. Details are in the Terms of Service.
        </p>
      </>
    ),
  },
  {
    id: 'email',
    title: 'Email',
    content: (
      <>
        <p>
          Transactional email is sent from noreply@jobfinda.app. Account and security emails — including
          address verification, password reset, and messages required to operate your account — are always
          sent. You cannot opt out of those.
        </p>
        <p>
          You may opt out of marketing email by emailing{' '}
          <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>. Opting out of marketing does not
          stop security and account emails. In Settings you can also choose whether we email you about
          sign-ins, submitted applications, and added credits.
        </p>
      </>
    ),
  },
  {
    id: 'retention',
    title: 'Retention',
    content: (
      <>
        <p>
          We keep account data until you close your account. After you close your account, we delete that
          data within 30 days, except:
        </p>
        <ul>
          <li>records we keep when the law requires it, or for tax or fraud prevention (for example, payment records); and</li>
          <li>copies in backups, which are deleted as those backups roll off.</li>
        </ul>
        <p>You can close your account from Settings. You can also ask us to delete it by email, as described below.</p>
      </>
    ),
  },
  {
    id: 'security',
    title: 'Security',
    content: (
      <>
        <p>
          We protect personal information with encryption in transit (HTTPS), hashed passwords, and
          least-privilege access, meaning access is limited to what is needed to operate the Service.
          Hashed device fingerprints are used for new sign-in alerts.
        </p>
        <p>
          No method of transmission or storage is 100% secure. We cannot guarantee absolute security.
          If we discover a breach of personal information, we will notify affected people and regulators
          as required by law.
        </p>
      </>
    ),
  },
  {
    id: 'rights',
    title: 'Your privacy rights',
    content: (
      <>
        <p>You may ask us to:</p>
        <ul>
          <li><strong>Access</strong> the personal information we hold about you;</li>
          <li><strong>Correct</strong> inaccurate personal information;</li>
          <li><strong>Delete</strong> personal information, subject to the exceptions in the Retention section;</li>
          <li><strong>Port</strong> your information, by receiving a copy in a commonly used electronic format; and</li>
          <li><strong>Opt out of marketing email.</strong> Security and account emails are still sent.</li>
        </ul>
        <p>
          You can update your name and profile in the app, adjust notification preferences in Settings,
          and close your account from Settings. For any of the requests above, email{' '}
          <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> from the address on your account,
          or include that address in the message. Say which right you want to use.
        </p>
        <h3>Verification</h3>
        <p>
          We verify that the request comes from the account holder before we complete it. We may use your
          signed-in session, send a confirmation to the account email, or ask for information we can match
          to the account. We use that information only to verify the request.
        </p>
        <h3>Appeals</h3>
        <p>
          If we deny a request, you may appeal by emailing{' '}
          <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> with the subject line “Privacy
          request appeal.” Include the request you are appealing and why you believe the decision should
          change. We will review the appeal and respond within the time required by applicable law. If we
          deny the appeal, we will tell you how to contact your state attorney general where the law gives
          you that option.
        </p>
        <h3>No discrimination</h3>
        <p>
          We will not discriminate against you for exercising a privacy right. We will not deny the
          Service, charge a different credits price, or provide a lower quality of service because you
          made a request.
        </p>
      </>
    ),
  },
  {
    id: 'california',
    title: 'California residents',
    content: (
      <>
        <p>
          If you are a California resident, the California Consumer Privacy Act, as amended by the
          California Privacy Rights Act (CCPA/CPRA), gives you specific rights. Some duties in that law
          apply only above a size or volume threshold. You may send a request either way, and we will
          honor the rights in this section.
        </p>
        <p>You have the right to:</p>
        <ul>
          <li>know and access the personal information we collected about you;</li>
          <li>correct inaccurate personal information;</li>
          <li>delete personal information, subject to legal exceptions;</li>
          <li>receive a portable copy;</li>
          <li>
            opt out of the “sale” of personal information and of “sharing” for cross-context behavioral
            advertising. We do not sell personal information, and we do not share it for cross-context
            behavioral advertising, so there is no sale or sharing to opt out of. You may still email us
            and we will confirm that; and
          </li>
          <li>
            limit the use of sensitive personal information. We use your hashed password, and any legal
            or eligibility answer you choose to save, only to provide the Service you request (including
            an application you approve). We do not use sensitive personal information to infer
            characteristics about you for advertising.
          </li>
        </ul>
        <p>
          In the preceding 12 months, the categories we collect are the ones listed in Information we
          collect. In California’s terms, those categories are identifiers (such as name, email, IP
          address, and device information); customer records (your account and profile); commercial
          information (credit purchases and payment records, not card numbers); professional information
          (your resume, cover letters, job preferences, and application materials); internet or network
          activity limited to your use of this Service (chat, applications, and security logs), not your
          browsing on other websites; and sensitive personal information limited to account login,
          stored as a hash, and legal or eligibility answers you choose to save.
        </p>
        <p>
          We collect this information from you, from the device and browser you use to reach the Service,
          and from Stripe as a payment confirmation. We do not sell these categories, and we do not share
          them for cross-context behavioral advertising. We retain them as described in Retention.
        </p>
        <p>
          You will not be discriminated against for exercising these rights. You may use an authorized
          agent, as California law allows. We may ask for proof that the agent is authorized to act for
          you, and we may still verify your identity directly.
        </p>
        <p>
          We do not share personal information with third parties for their own direct marketing. That
          is the disclosure California’s “Shine the Light” law (Civil Code section 1798.83) asks us to make.
        </p>
        <p>
          Send California requests to <a href="mailto:support@jobfinda.app">support@jobfinda.app</a>.
          We verify the request, and you may appeal a denial, as described in Your privacy rights.
        </p>
      </>
    ),
  },
  {
    id: 'states',
    title: 'Other US state privacy laws',
    content: (
      <>
        <p>
          Residents of other states may have similar rights. This section covers, among others, the
          Virginia Consumer Data Protection Act, the Colorado Privacy Act, the Connecticut Data Privacy
          Act, the Texas Data Privacy and Security Act, the Oregon Consumer Privacy Act, and the Indiana
          Consumer Data Protection Act (effective January 1, 2026).
        </p>
        <p>
          Depending on the state, those rights include access, correction, deletion, and a portable copy,
          and the right to opt out of the sale of personal data and of targeted advertising. We do not
          sell personal information, and we do not use it for targeted advertising or for cross-context
          behavioral advertising. An opt-out request will not change a sale or an advertising practice,
          because we do not do those things. We will confirm that when you write to us.
        </p>
        <p>
          Some of these laws apply only above a size or volume threshold, and some include exceptions.
          You may email <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> whether or not a
          threshold applies. We will verify the request, respond as described in Your privacy rights, and
          accept an appeal if we deny it. We will not discriminate against you for making the request.
          If an appeal is denied, we will explain how to contact your state attorney general where that
          state’s law provides that step.
        </p>
      </>
    ),
  },
  {
    id: 'signals',
    title: 'Do Not Track and Global Privacy Control',
    content: (
      <>
        <p>
          Some browsers send a Do Not Track signal or a Global Privacy Control (GPC) signal. GPC is a
          preference to opt out of the sale of personal information and of sharing for cross-context
          behavioral advertising.
        </p>
        <p>
          We do not sell personal information, and we do not share it for cross-context behavioral
          advertising. We also do not use third-party ad trackers. Because of that, a GPC signal has no
          further effect on how we handle your information: there is no sale or ad sharing to turn off.
          We treat a GPC signal as that opt-out preference, and it does not change account, security, or
          application processing you have asked us to do.
        </p>
        <p>
          We do not change our practices in response to a Do Not Track signal beyond the same point.
          There is no sale, sharing for cross-context behavioral advertising, or third-party ad tracking
          to disable. You can still email <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> with
          any privacy request.
        </p>
      </>
    ),
  },
  {
    id: 'children',
    title: 'Children',
    content: (
      <>
        <p>
          The Service is not directed at children. You must be at least 18 years old to create an account
          or use the Service. We do not knowingly collect personal information from anyone under 18. If
          you believe someone under 18 has given us personal information, email{' '}
          <a href="mailto:support@jobfinda.app">support@jobfinda.app</a> and we will delete it and close
          the account.
        </p>
      </>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to this policy',
    content: (
      <>
        <p>
          We may update this policy. When we make a material change, we will change the “Last updated”
          date at the top of this page and give you notice by email to the address on your account, or by
          a notice in the app, before the change takes effect. If you keep using the Service after the
          update takes effect, the updated policy applies.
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
          See also the <Link to="/terms">Terms of Service</Link>.
        </p>
      </>
    ),
  },
];

export default function Privacy() {
  return (
    <div className="container legal-page">
      <h1>Privacy Policy</h1>
      <p className="small muted legal-kicker">Last updated: December 13, 2026</p>
      <p className="lede">
        This policy explains what Jobfinda AI collects, who receives it, how long we keep it, and how to
        use your privacy rights. It is written for users in the United States.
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
