(() => {
  "use strict";

  const CONFIG = window.TWITCH_CONFIG || {};
  const MAX_MESSAGES = 50;
  const IRC_URL = "wss://irc-ws.chat.twitch.tv:443";
  const OAUTH_URL = "https://id.twitch.tv/oauth2";
  const STORAGE_KEY = "chatline.twitch.auth";
  const $ = (id) => document.getElementById(id);

  const channelInput = $("channel-input");
  const connectButton = $("connect-button");
  const disconnectButton = $("disconnect-button");
  const authButton = $("auth-button");
  const messageList = $("message-list");
  const emptyState = $("empty-state");
  const notice = $("notice");
  const connectionState = $("connection-state");
  const connectionLabel = $("connection-label");
  const messageCount = $("message-count");
  const channelCaption = $("channel-caption");
  const authLabel = $("auth-label");
  const authDescription = $("auth-description");

  let socket = null;
  let messages = [];
  let auth = readAuth();
  let reconnectTimer = null;
  let intentionalClose = false;

  function readAuth() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"); }
    catch { return null; }
  }

  function saveAuth(value) {
    auth = value;
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
    updateAuthUI();
  }

  function updateAuthUI() {
    const linked = Boolean(auth?.accessToken && auth?.login);
    const configured = Boolean(CONFIG.clientId && CONFIG.clientId !== "YOUR_TWITCH_CLIENT_ID");
    authLabel.textContent = linked ? `Connected as @${auth.login}` : "Twitch account not connected";
    authDescription.textContent = linked
      ? "Account connected. You can now enter a channel below."
      : configured
        ? "Sign in to Twitch, then enter the channel name in step 2."
        : "The site owner must add the Twitch Client ID before sign-in can work.";
    authButton.textContent = linked ? "Switch Twitch account ↗" : "Sign in with Twitch ↗";
    connectButton.disabled = !linked;
    channelInput.placeholder = linked ? "enter Twitch channel name" : "sign in first, then enter a channel";
  }

  function setStatus(state, label) {
    connectionState.className = "connection-state" + (state === "connected" ? " connected" : state === "connecting" ? " connecting" : "");
    connectionLabel.textContent = label;
  }

  function showNotice(message) {
    notice.textContent = message || "";
  }

  function randomString(length = 64) {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function base64Url(bytes) {
    let binary = "";
    bytes.forEach((byte) => binary += String.fromCharCode(byte));
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function sha256(value) {
    return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
  }

  function requireClientId() {
    if (!CONFIG.clientId || CONFIG.clientId === "YOUR_TWITCH_CLIENT_ID") {
      showNotice("Setup required: add your Twitch Client ID to config.js first.");
      return false;
    }
    return true;
  }

  async function startOAuth() {
    if (!requireClientId()) return;
    const verifier = randomString(48);
    const state = randomString(16);
    sessionStorage.setItem("chatline.pkce.verifier", verifier);
    sessionStorage.setItem("chatline.pkce.state", state);

    const params = new URLSearchParams({
      response_type: "code",
      client_id: CONFIG.clientId,
      redirect_uri: CONFIG.redirectUri,
      scope: "chat:read",
      state,
      code_challenge: await sha256(verifier),
      code_challenge_method: "S256"
    });
    location.href = `${OAUTH_URL}/authorize?${params.toString()}`;
  }

  async function exchangeCode(code) {
    const verifier = sessionStorage.getItem("chatline.pkce.verifier");
    const expectedState = sessionStorage.getItem("chatline.pkce.state");
    const actualState = new URLSearchParams(location.search).get("state");
    if (!verifier || !expectedState || actualState !== expectedState) {
      throw new Error("OAuth state check failed. Please connect your account again.");
    }

    const body = new URLSearchParams({
      client_id: CONFIG.clientId,
      grant_type: "authorization_code",
      code,
      redirect_uri: CONFIG.redirectUri,
      code_verifier: verifier
    });
    const response = await fetch(`${OAUTH_URL}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Twitch authorization failed.");

    sessionStorage.removeItem("chatline.pkce.verifier");
    sessionStorage.removeItem("chatline.pkce.state");
    history.replaceState({}, document.title, location.pathname);

    const profile = await validateToken(data.access_token);
    saveAuth({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + data.expires_in * 1000,
      login: profile.login,
      userId: profile.user_id
    });
    showNotice("Twitch account connected. You can now join a channel.");
  }

  async function validateToken(token) {
    const response = await fetch(`${OAUTH_URL}/validate`, {
      headers: { Authorization: `OAuth ${token}` }
    });
    if (!response.ok) throw new Error("Could not validate Twitch access token.");
    return response.json();
  }

  async function getValidToken() {
    if (!auth?.accessToken) throw new Error("Connect your Twitch account first.");
    if (auth.expiresAt && Date.now() < auth.expiresAt - 60000) return auth.accessToken;
    if (!auth.refreshToken) throw new Error("Your Twitch session expired. Connect your account again.");

    const body = new URLSearchParams({
      client_id: CONFIG.clientId,
      grant_type: "refresh_token",
      refresh_token: auth.refreshToken
    });
    const response = await fetch(`${OAUTH_URL}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    const data = await response.json();
    if (!response.ok) {
      saveAuth(null);
      throw new Error("Twitch session expired. Connect your account again.");
    }
    const profile = await validateToken(data.access_token);
    saveAuth({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + data.expires_in * 1000,
      login: profile.login,
      userId: profile.user_id
    });
    return data.access_token;
  }

  function parseTags(raw) {
    const tags = {};
    raw.split(";").forEach((part) => {
      const index = part.indexOf("=");
      if (index < 0) return;
      const key = part.slice(0, index);
      const value = part.slice(index + 1).replace(/\\s/g, " ").replace(/\\:/g, ";").replace(/\\r/g, "\r").replace(/\\n/g, "\n").replace(/\\\\/g, "\\");
      tags[key] = value;
    });
    return tags;
  }

  function parsePrivmsg(line) {
    const match = line.match(/^(?:@([^ ]+) )?:([^! ]+)!([^ ]+) PRIVMSG #[^ ]+ :(.*)$/);
    if (!match) return null;
    const tags = match[1] ? parseTags(match[1]) : {};
    const login = match[2];
    const displayName = tags["display-name"] || login;
    const timestamp = tags["tmi-sent-ts"] ? Number(tags["tmi-sent-ts"]) : Date.now();
    return {
      login,
      displayName,
      text: match[4],
      color: tags.color || "#b8a2ff",
      time: Number.isFinite(timestamp) ? new Date(timestamp) : new Date()
    };
  }

  function addMessage(message) {
    messages.push(message);
    if (messages.length > MAX_MESSAGES) messages.shift();
    renderMessages();
  }

  function renderMessages() {
    messageList.replaceChildren();
    messageCount.textContent = String(messages.length);
    if (!messages.length) {
      messageList.append(emptyState);
      return;
    }
    messages.forEach((message) => {
      const row = document.createElement("div");
      row.className = "chat-message";
      const time = document.createElement("time");
      time.className = "message-time";
      time.textContent = message.time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const body = document.createElement("div");
      body.className = "message-body";
      const author = document.createElement("span");
      author.className = "message-author";
      author.style.color = message.color;
      author.textContent = message.displayName;
      const text = document.createElement("span");
      text.className = "message-text";
      text.textContent = message.text;
      body.append(author, text);
      row.append(time, body);
      messageList.append(row);
    });
    messageList.scrollTop = messageList.scrollHeight;
  }

  async function connectToChannel() {
    showNotice("");
    if (!requireClientId()) return;
    const channel = channelInput.value.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{1,25}$/.test(channel)) {
      showNotice("Enter a valid Twitch channel name.");
      channelInput.focus();
      return;
    }

    let token;
    try { token = await getValidToken(); }
    catch (error) { showNotice(error.message); return; }

    disconnect(true);
    intentionalClose = false;
    setStatus("connecting", "CONNECTING");
    connectButton.disabled = true;
    channelCaption.textContent = `CONNECTING TO #${channel.toUpperCase()}`;
    socket = new WebSocket(IRC_URL);
    const currentSocket = socket;

    currentSocket.addEventListener("open", () => {
      if (socket !== currentSocket) return;
      currentSocket.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
      currentSocket.send(`PASS oauth:${token}`);
      currentSocket.send(`NICK ${auth.login}`);
      currentSocket.send(`JOIN #${channel}`);
    });

    currentSocket.addEventListener("message", (event) => {
      if (socket !== currentSocket) return;
      const lines = String(event.data).split("\r\n");
      lines.forEach((line) => {
        if (!line) return;
        if (line.startsWith("PING ")) {
          currentSocket.readyState === WebSocket.OPEN && currentSocket.send(line.replace("PING", "PONG"));
          return;
        }
        if (line.includes(" 001 ")) {
          setStatus("connected", "CONNECTED");
          disconnectButton.disabled = false;
          connectButton.disabled = false;
          channelCaption.textContent = `LISTENING TO #${channel.toUpperCase()}`;
          showNotice("");
          return;
        }
        if (line.includes(" NOTICE ") && /Login authentication failed|Improperly formatted auth/i.test(line)) {
          showNotice("Twitch rejected the login. Reconnect your Twitch account.");
          disconnect();
          return;
        }
        if (line.includes(" PRIVMSG ")) {
          const message = parsePrivmsg(line);
          if (message) addMessage(message);
        }
      });
    });

    currentSocket.addEventListener("error", () => {
      if (socket === currentSocket) showNotice("Connection error. Check your network and try again.");
    });
    currentSocket.addEventListener("close", () => {
      if (socket !== currentSocket) return;
      socket = null;
      connectButton.disabled = !auth?.accessToken;
      disconnectButton.disabled = true;
      if (!intentionalClose) {
        setStatus("disconnected", "DISCONNECTED");
        channelCaption.textContent = "CONNECTION CLOSED";
      }
    });
  }

  function disconnect(silent = false) {
    intentionalClose = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (socket) {
      const current = socket;
      socket = null;
      if (current.readyState === WebSocket.OPEN) current.close(1000, "User disconnected");
      else if (current.readyState === WebSocket.CONNECTING) current.close();
    }
    connectButton.disabled = !auth?.accessToken;
    disconnectButton.disabled = true;
    setStatus("disconnected", "NOT CONNECTED");
    if (!silent) channelCaption.textContent = "WAITING FOR CHANNEL";
  }

  async function handleOAuthReturn() {
    const params = new URLSearchParams(location.search);
    const error = params.get("error");
    const code = params.get("code");
    if (error) {
      history.replaceState({}, document.title, location.pathname);
      showNotice(params.get("error_description") || "Twitch authorization was cancelled.");
      return;
    }
    if (!code) return;
    try { await exchangeCode(code); }
    catch (err) {
      history.replaceState({}, document.title, location.pathname);
      showNotice(err.message);
    }
  }

  authButton.addEventListener("click", startOAuth);
  connectButton.addEventListener("click", connectToChannel);
  disconnectButton.addEventListener("click", () => disconnect());
  channelInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") connectToChannel();
  });

  updateAuthUI();
  renderMessages();
  handleOAuthReturn();
})();