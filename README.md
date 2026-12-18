# Chatline — Twitch Chat Monitor

A small, browser-based Twitch chat monitor. Connect your Twitch account, enter a channel name, and read its live chat without opening the stream.

**Live app:** https://andrikck2005.github.io/twitch-client/

## Features

- Twitch OAuth using Authorization Code with PKCE (no client secret).
- Direct browser connection to Twitch chat over WebSocket.
- Live messages with display names, timestamps, and Twitch user colors.
- Keeps only the latest 50 messages in the current page session.
- Responsive layout for desktop and mobile.
- No application backend, database, or third-party runtime dependencies.

## Setup

The app needs a Twitch Developer Application. This is a one-time setup by the repository owner.

1. Open the [Twitch Developer Console](https://dev.twitch.tv/console/apps) and register an application.
2. Set the OAuth Redirect URL to exactly:

   `https://andrikck2005.github.io/twitch-client/`

3. Choose **Public** as the client type.
4. Copy the application's **Client ID**.
5. Open `config.js` in this repository and replace `YOUR_TWITCH_CLIENT_ID` with that Client ID.
6. Commit the change. GitHub Actions will publish the site.

The Client ID is intended to be public. **Never add a Client Secret, access token, or refresh token to the repository.**

## Run locally

For local testing, add `http://localhost:8000/` as another OAuth Redirect URL in your Twitch application and temporarily use it as `redirectUri` in `config.js`. Then serve the folder:

```bash
python3 -m http.server 8000
```

Open http://localhost:8000/.

## How it works

The page requests the `chat:read` permission using Twitch's PKCE OAuth flow. It then connects directly from the browser to Twitch's IRC-over-WebSocket endpoint. Messages are rendered as text (not HTML), and the in-memory message list is capped at 50 entries.

OAuth tokens are stored in this browser's local storage so the session can survive a page reload. The app attempts to refresh an expired access token using the refresh token. You can revoke the app's access from your Twitch account's Connections settings.

No chat messages are sent to a project server. The browser communicates directly with Twitch.

## Deployment

The `.github/workflows/pages.yml` workflow deploys the repository to GitHub Pages when changes are pushed to `main`, and can also be started manually.

If Pages has not been enabled for the repository yet, open **Settings → Pages** and set the build and deployment source to **GitHub Actions**.

## Project structure

```text
.
├── .github/workflows/pages.yml
├── app.js
├── config.js
├── index.html
├── style.css
└── README.md
```

## Limitations

- This is a read-only chat viewer; it does not send messages.
- The browser must remain open while monitoring chat.
- Twitch may disconnect inactive or unauthorized sessions; reconnect if needed.
- The app depends on Twitch's OAuth and chat services and their current policies.

## License

MIT