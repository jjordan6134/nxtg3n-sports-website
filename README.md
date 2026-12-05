NXTG3N Sports is a Next.js App Router site for athlete representation, editorial updates, and athlete applications.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## NXTG3N environment setup

Copy `.env.example` to `.env.local` for local configuration. Set the same values in Vercel under Project Settings > Environment Variables:

```text
NEXT_PUBLIC_SITE_URL=https://your-domain.example
NEXT_PUBLIC_GA_ID=
NEXT_PUBLIC_ADSENSE_CLIENT=
RESEND_API_KEY=your-resend-api-key
FORM_TO_EMAIL=inbox@your-domain.example
FORM_FROM_EMAIL=forms@your-domain.example
```

The Resend variables are required for successful form delivery and are server-only. Never commit `.env.local` or put the Resend key in a `NEXT_PUBLIC_` variable.

Verify a production build with:

```bash
npm run build
```

## Reviewed roster media mentions

The shared six-athlete integration uses Neon PostgreSQL for durable master News
records and reviewed many-to-many athlete links. A persistent Python queue matches
each shared source against the roster, with OS-authenticated human content and
mapping approval. The existing Vynce ID, News content and athlete routes are
preserved; Langston's requested route alias redirects to his existing profile.
All 25 registered source ecosystems remain disabled pending verified ingestion.
Live publishing is disabled
by default; no database or runner has been deployed.

See [the setup and staging runbook](tools/nxtg3n-media-monitor/docs/WEBSITE_SETUP.md)
for exact environment names, migration/test commands, Vercel configuration,
persistent-worker installation, approval limitations and manual kill switches.
See [source verification status](tools/nxtg3n-media-monitor/docs/SOURCE_VERIFICATION.md)
before enabling any source.
