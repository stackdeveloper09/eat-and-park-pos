# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

## Management Agent setup

The staff-panel Management Agent is available to active admin and owner accounts. It sends the user's message plus a filtered business summary (totals, counts, and up to eight low-stock item names) to Gemini; customer and staff personal details are not included automatically. Gemini can only propose navigation, a daily staff target, or a supported operating expense, and the user must confirm before an action is applied. Requests are limited to 30 per user per India calendar day.

The agent calls the Vercel serverless route `/api/management-assistant`. Keep `GEMINI_API_KEY` in Vercel's server-side environment variables; do not put it in Vite variables or client code. The route also needs a Firebase service-account JSON secret to verify staff access and atomically enforce the 30-request daily limit in Firestore:

1. In Vercel Project Settings → Environment Variables, add `FIREBASE_SERVICE_ACCOUNT_JSON` with the JSON contents of a service account from the same Firebase project. Grant that service account the minimum Firestore read/write role needed for the `staff` and `managementAgentUsage` documents (for example, Cloud Datastore User).
2. Ensure `GEMINI_API_KEY` is configured for the Vercel deployment. `FIREBASE_PROJECT_ID` is optional when the service-account JSON includes its matching `project_id`; if set, it must match.
3. Redeploy the Vercel project so the serverless route receives the new environment variable.

Never commit the service-account JSON or place either secret in client-side environment variables.

New source-code features cannot be edited by the deployed Management Agent; those still require an authorized developer/Copilot change.

## Production rollback and Firestore backup

- **Vercel rollback:** Open the project’s **Deployments** page, select the last known-good production deployment, and choose **Promote to Production** (or **Rollback** if shown). Verify the production URL and key flows after the deployment switches.
- **Manual Firestore export:** With `gcloud` authenticated and the correct project selected, export to a Cloud Storage bucket:

  ```sh
  gcloud config set project YOUR_FIREBASE_PROJECT_ID
  gcloud firestore export gs://YOUR_BACKUP_BUCKET/firestore/YYYY-MM-DD
  ```

  Ensure the bucket exists and the exporting identity has Firestore export and bucket-write permissions. Keep the export private and verify it appears in the bucket.
