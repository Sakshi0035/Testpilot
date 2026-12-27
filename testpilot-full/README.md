# TestPilot
## Deploy on Render
1. Unzip and push this folder to a GitHub or GitLab repo.
2. Render: New > Web Service > pick the repo. Runtime: Docker.
3. Add environment variable APP_PASSWORD. Deploy.
4. Open the URL; any username, your password.

## AI test writing
Get a free key at console.groq.com and set AI_API_KEY. Optional: AI_MODEL, AI_BASE_URL.
Page text is sent to the AI provider, so test only non-private sites.

## Test file
A JSON list of {name, steps}. Steps: goto, click, fill (+value), expectText, expectVisible, expectDialog, wait (ms).

## Limits
Websites only (not APK or EXE). ZIPs must be built static sites. One run at a time. Reports are not stored, so download them.
The sample test is written for demoblaze.com.
Only test sites you own or have permission to test.
