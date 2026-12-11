# Firebase Hosting deployment

The primary site is https://pathfinder-portal.web.app/ in the Firebase project
`pathfinder-portal`. Local `.env.local` configuration must use this project.

```sh
npm run deploy:firebase
```

This deploys the application and `firestore.rules`. The Hosting predeploy steps
run TypeScript checks, profile tests, and `npm run build:firebase`, which builds
assets for the root URL. Hosting serves only `dist`, with a single-page app
fallback. Sign in to the Firebase CLI with an account that can deploy to this
project before running the command.

In Firebase Authentication, enable Google sign-in and include
`pathfinder-portal.web.app` in Authorized domains. Keep
`pathfinder-portal.firebaseapp.com` as the Firebase auth domain in the web app
configuration. Account approval and admin setup are described below.

The optional GitHub Pages build still uses `npm run build` and the original
`/Pathfinder-Club-Portal/` base path.

# GitHub Pages deployment

The site is configured for https://hearyaldy.github.io/Pathfinder-Club-Portal/.
The workflow in `.github/workflows/deploy-pages.yml` builds the application
and deploys `dist` on pushes to `main`, or when run manually from Actions.

## Repository settings

1. Open https://github.com/hearyaldy/Pathfinder-Club-Portal/settings/pages.
   Select **GitHub Actions** under **Build and deployment → Source**.
2. Open https://github.com/hearyaldy/Pathfinder-Club-Portal/settings/secrets/actions.
   Add each of the following as a **repository secret**, copying its value
   from your local `.env.local` without surrounding quotes:

   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`

3. Commit and push the application source, `package.json`, `package-lock.json`,
   `vite.config.ts`, and the deployment workflow to `main`. Include the new
   Firebase source files required by the current application. Review the staged
   changes before committing. Do not commit `.env.local`, other `.env` files,
   `serviceAccountKey.json`, `node_modules`, or `dist`.
4. Open the repository **Actions** tab and check **Deploy to GitHub Pages**.
   If source is already pushed when secrets are added, select **Run workflow**.
5. Open the site URL and verify sign-in, registration, and member data access.

## Firebase and private configuration

The `.gitignore` excludes local `.env` files and the service account key.
The workflow receives only the six Firebase web configuration values above.
Vite includes `VITE_*` variables in the public JavaScript bundle; GitHub
Secrets keep their source values out of Git but do not make browser values
private. Never supply service account credentials or private API keys to Vite.

GitHub Pages hosts static files. Firebase Authentication and Firestore remain
hosted by Firebase. This workflow does not deploy Firestore rules or execute
administrative seed scripts.

Before using real member data, review the current Firestore rules: they permit
public member reads and public attendance writes. User role and approval changes are restricted to approved Super Admins.
Deploy reviewed rules separately through Firebase. If using Firebase OAuth or
email action links, configure `hearyaldy.github.io` as an authorized domain in
Firebase Authentication settings; retain the Firebase project's auth domain
in `VITE_FIREBASE_AUTH_DOMAIN`.

## Local verification

Member scoring is available in **Live Attendance → Score** for authorized leaders.
Regular events use a 70-point total; Investiture events use 80 points.
Attendance points follow current check-ins. Unit rankings average evaluation
percentages across the church, using each member's unit when scores were saved.
Scoring requires the `/evaluations` rules in `firestore.rules`; score queries
are scoped to the selected church. GitHub Pages does not deploy those rules.

```sh
npm run test:scoring
npm run build
npm run lint
npm run preview
```

Open the preview URL with `/Pathfinder-Club-Portal/` appended.

Reference: https://vite.dev/guide/static-deploy.html#github-pages

## Google sign-in and account approval

1. In Firebase Authentication → Sign-in method, enable **Google** and set the
   support email. Keep Email/Password enabled for existing accounts.
2. Add `localhost`, `pathfinder-portal.web.app`, and `hearyaldy.github.io` to Authentication → Settings →
   Authorized domains (plus any other host used to run the portal).
3. Deploy `firestore.rules` to the same Firebase project before releasing the
   app. GitHub Pages deployment does not publish Firestore rules. Use your
   existing Firebase rules deployment process or paste the file into the
   Firestore Rules editor and publish it.
4. Keep an existing Super Admin profile. Existing profiles without
   `accountStatus` retain their access. If none exists, use the trusted Admin
   SDK script `npm run set-role -- <email> "Super Admin"` for an existing profile;
   accounts created through this flow must also have `accountStatus` set to
   `Approved` by a trusted administrator in Firestore. New users cannot promote
   or approve themselves.

New Google users sign in, choose a club, and submit a Pending request. New
email accounts also choose a club and wait for approval. Super Admins open
**Manage Users**, filter **Pending**, open the user, confirm the church/club,
assign a role, select **Approved** (or **Rejected**), and save. Changes apply
live. Returning users keep their approved club and role. Club selection records
membership; existing leadership permissions continue to use church and role
scope. Profiles without a club can be assigned one in user details.

Verify with two accounts: submit a request, confirm leadership access is absent,
approve and assign a role from a Super Admin account, then confirm access appears
without reloading. Repeat with rejection and try signing out/in while pending.
Verify an ordinary account cannot write its own role or approval through the SDK.

Reference: https://firebase.google.com/docs/auth/web/google-signin

For isolated rules tests (Firebase CLI and Java required):

```sh
firebase emulators:exec --config firebase.emulator.json --only firestore --project demo-pathfinder-approval 'npm run test:auth-rules'
```

Or, with that emulator already running:

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8088 npm run test:auth-rules
```

The rules tests use an isolated demo project, cover pending/rejected users,
self-promotion attempts, invalid club assignments, Super Admin approval, and
public guest features. They do not access the live Firebase project.

## Sample data cleanup

Sample records can be audited with `node --import tsx scripts/cleanupSampleData.ts`.
The command is read-only unless `--apply` is added. The cleanup matches seed IDs
and identity fields, checks for references from preserved records, and keeps
real accounts and the Super Admin. With `--apply`, it backs up matched sample
Firestore records and demo Auth accounts in a private local temporary directory
before deleting them. Do not run `npm run seed:firebase` on the release project.
The fixture data remains in source for tests and explicit development seeding;
the app never loads it automatically.

## Student Grades and workbook import

Approved leaders can open **Student Grades** from the navigation. Select a club,
school year, and quarter. Each enrollment stores the student's school grade,
section, and roster number separately from Pathfinder advancement classes, and
may optionally link to a registered member. Blank marks mean unrecorded; zero
means an explicitly recorded zero.

Academic attendance earns 10 points for Present or Late and 0 for Absent or
Excused. Uniform marks are separate, out of 70 or 80. Individual induction,
marching/drill, marching exam, and Pledge & Law assessments are out of 100.
Existing event evaluation scores and unit drill rubrics are unchanged. No final
weighted grade is calculated until a grading policy is defined.

**Import Excel** accepts the original Falcon workbook layout and exports from
Student Grades. Review the target school year/quarter and the Pledge & Law
quarter before confirming. Legacy uniform maxima are inferred from the marks
for each meeting and should be reviewed. Roster numbers distinguish students
with matching nicknames. A name appearing only in the second roster is kept as
a student with no invented first-quarter meeting marks. Missing marks stay blank.
Imports create missing records and preserve existing records. Imports commit
one student at a time; after an interrupted import, retrying is safe. Use the
student editor to correct existing marks. The original workbook is not bundled
into the website or automatically imported.

**Export Excel** and **Print** use the selected year, quarter, grade/section,
and student search. Exports preserve raw scores, blank values, and each
student's uniform maximum, and can be imported again. These are academic
records, so Excel import does not create membership registrations with missing
parental or medical details.

Grading records use `gradingStudents`, `gradingMeetings`, and
`gradingAssessments`. Deploy the updated `firestore.rules` with the app.
Super Admins, Mission Youth Directors, and District Coordinators can manage
records across clubs. Other approved leaders are limited to their church and
assigned club; legacy leaders with no assigned club retain church-wide access.
Parents, members, pending users, and rejected users cannot read these records.

Run `npm run test:grading` for workbook conversion and grading validation tests.
The emulator security suite also tests grading permissions and score ranges.
For an isolated browser test, run the Auth and Firestore emulators using
`firebase.emulator.json`, then start Vite with a `demo-*` project and
`VITE_USE_FIREBASE_EMULATORS=true`. Production builds never connect to emulators.

The administrative `scripts/importGradingWorkbook.ts` supports explicit target
club, school year, main quarter and Pledge & Law quarter arguments. It audits
by default; `--apply` creates missing records and saves a private import manifest
for review. It never replaces existing grading records.
