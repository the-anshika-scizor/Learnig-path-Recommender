# AI-Powered Personalized Learning Path Recommender

## What you need
1. **Node.js** must be installed. If it isn't, download it here: https://nodejs.org (get the LTS version)
2. A **free Gemini API key**: go to https://aistudio.google.com/apikey with your Google account → "Create API Key" — no card needed for the free tier.

## Steps

1. Extract/save this folder anywhere on your computer.

2. Open Terminal / Command Prompt and navigate into the folder:
   ```
   cd learning-path-app
   ```

3. Install dependencies (only needs to be done once):
   ```
   npm install
   ```

4. Start the app:
   ```
   npm run dev
   ```

5. A link like `http://localhost:5173` will appear in the terminal — open it in your browser.

6. The first time the app opens, it will ask for your Gemini API key — paste it there. The key is stored only in your browser (localStorage) and is never sent anywhere else.

7. Now type your goal (e.g. "I want to become a data scientist in 6 months") and click "Chart my path" — the AI will generate a live roadmap.

## How this project works (for submission)

- **Conversational interface**: The user describes their goal in free text.
- **Learner profiling engine**: The text is converted into a structured profile (level, interests, goal) by the AI.
- **Recommendation engine**: Suggests relevant courses/projects based on the profile.
- **Learning path generator**: Sequences milestones with prerequisites into a graph (roadmap).
- **AI assistant**: Explains "why recommended" for each milestone, and answers follow-up questions.
- **Dashboard**: Progress %, milestone status, and the path updates based on feedback.

**Architecture**: Three separate AI prompts are used —
1. Profile extractor (text → structured JSON)
2. Path generator (profile → roadmap JSON with prerequisites)
3. Explainer (Q&A, plain text answers)

## Build (for a production version, optional)
```
npm run build
```
This creates a `dist` folder, which can be uploaded to any static hosting service (Netlify, Vercel, GitHub Pages).

## Deploying so evaluators don't need to enter an API key

The app checks for a `VITE_GEMINI_API_KEY` environment variable at build time. If it's set, the setup
screen is skipped entirely and the app works immediately for anyone visiting the deployed URL — no
manual key entry needed.

**On Vercel:**
1. Import this repo as a project (Vercel auto-detects the Vite build settings — no changes needed).
2. Before deploying, go to Project Settings → Environment Variables and add:
   - Name: `VITE_GEMINI_API_KEY`
   - Value: your Gemini API key
3. Deploy. The live URL will work immediately with no setup screen for visitors.

**Note:** because this app calls the Gemini API directly from the browser (no backend server), the
key is technically readable inside the deployed app's JavaScript bundle by anyone who inspects it.
This is an acceptable trade-off for a free-tier, no-billing key in a prototype/demo context, but is
not recommended for a real production deployment — see "Future Scope" in the solution documentation
for the recommended fix (a backend proxy that keeps the key server-side).
