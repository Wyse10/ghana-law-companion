/**
 * Ghana Law Companion - Modern Client Application Logic
 */

// 26 Official Chapters of the 1992 Constitution of Ghana
const CONSTITUTION_CHAPTERS = [
  { num: "1", title: "The Constitution" },
  { num: "2", title: "Territories of Ghana" },
  { num: "3", title: "Citizenship" },
  { num: "4", title: "The Laws of Ghana" },
  { num: "5", title: "Fundamental Human Rights and Freedoms" },
  { num: "6", title: "The Directive Principles of State Policy" },
  { num: "7", title: "Representation of the People" },
  { num: "8", title: "The Executive" },
  { num: "9", title: "The Council of State" },
  { num: "10", title: "The Legislature" },
  { num: "11", title: "The Judiciary" },
  { num: "12", title: "Freedom and Independence of the Media" },
  { num: "13", title: "Finance" },
  { num: "14", title: "The Public Services" },
  { num: "15", title: "The Police Service" },
  { num: "16", title: "The Prisons Service" },
  { num: "17", title: "The Armed Forces of Ghana" },
  { num: "18", title: "Commission on Human Rights and Administrative Justice" },
  { num: "19", title: "National Commission for Civic Education" },
  { num: "20", title: "Decentralization and Local Government" },
  { num: "21", title: "Lands and Natural Resources" },
  { num: "22", title: "Chieftaincy" },
  { num: "23", title: "Commissions of Inquiry" },
  { num: "24", title: "Code of Conduct for Public Officers" },
  { num: "25", title: "Amendment of the Constitution" },
  { num: "26", title: "Miscellaneous" }
];

// State
let selectedChapterFilter = "";
let currentResponseData = null;
let currentSessionId = null;
let sessionTurnCount = 0;
let currentConversationMessages = [];
let currentUser = null;
let passwordResetToken = null;
let googleSignInEnabled = false;

// DOM Elements
const queryForm = document.getElementById("queryForm");
const queryInput = document.getElementById("queryInput");
const chapterSelect = document.getElementById("chapterSelect");
const submitBtn = document.getElementById("submitBtn");
const clearBtn = document.getElementById("clearBtn");
const suggestionsContainer = document.getElementById("suggestionsContainer");
const conversationIndicator = document.getElementById("conversationIndicator");
const conversationTurnCount = document.getElementById("conversationTurnCount");
const resetSessionBtn = document.getElementById("resetSessionBtn");
const newChatBtn = document.getElementById("newChatBtn");
const sessionList = document.getElementById("sessionList");
const conversationTranscript = document.getElementById("conversationTranscript");
const answerCard = document.getElementById("answerCard");

const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");
const errorBanner = document.getElementById("errorBanner");
const errorTitle = document.getElementById("errorTitle");
const errorMessage = document.getElementById("errorMessage");
const dismissErrorBtn = document.getElementById("dismissErrorBtn");

const loadingState = document.getElementById("loadingState");
const loadingStageText = document.getElementById("loadingStageText");
const resultsSection = document.getElementById("resultsSection");
const answerText = document.getElementById("answerText");
const citationsList = document.getElementById("citationsList");

const metricRetrieval = document.getElementById("metricRetrieval");
const metricGeneration = document.getElementById("metricGeneration");
const metricTotal = document.getElementById("metricTotal");
const metricSources = document.getElementById("metricSources");
const metricRequestId = document.getElementById("metricRequestId");

const toast = document.getElementById("toast");

const sidebar = document.getElementById("sidebar");
const openSidebarBtn = document.getElementById("openSidebarBtn");
const closeSidebarBtn = document.getElementById("closeSidebarBtn");

const authModal = document.getElementById("authModal");
const authOpenBtn = document.getElementById("authOpenBtn");
const accountMenu = document.getElementById("accountMenu");
const accountEmail = document.getElementById("accountEmail");
const logoutBtn = document.getElementById("logoutBtn");
const closeAuthBtn = document.getElementById("closeAuthBtn");
const authForm = document.getElementById("authForm");
const authTitle = document.getElementById("authTitle");
const authDescription = document.getElementById("authDescription");
const authMessage = document.getElementById("authMessage");
const authEmailField = document.getElementById("authEmailField");
const authPasswordField = document.getElementById("authPasswordField");
const authEmail = document.getElementById("authEmail");
const authPassword = document.getElementById("authPassword");
const authSubmitBtn = document.getElementById("authSubmitBtn");
const googleSignInBtn = document.getElementById("googleSignInBtn");
const createAccountBtn = document.getElementById("createAccountBtn");
const loginLinkBtn = document.getElementById("loginLinkBtn");
const resendVerificationBtn = document.getElementById("resendVerificationBtn");
const forgotPasswordBtn = document.getElementById("forgotPasswordBtn");

const helpModal = document.getElementById("helpModal");
const helpModalBtn = document.getElementById("helpModalBtn");
const closeHelpBtn = document.getElementById("closeHelpBtn");
const confirmHelpBtn = document.getElementById("confirmHelpBtn");

// Initialize application
document.addEventListener("DOMContentLoaded", () => {
  populateChapterSelect();
  checkBackendHealth();
  initializeAuth();
  attachEventListeners();
});

async function initializeAuth() {
  try {
    const response = await fetch("/api/auth/me");
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Unable to check sign-in status.");
    currentUser = data.user;
    updateAuthUI();
  } catch {
    currentUser = null;
    updateAuthUI();
  }
  try {
    const response = await fetch("/api/auth/options");
    const data = await response.json();
    googleSignInEnabled = response.ok && data.googleSignInEnabled === true;
  } catch {
    googleSignInEnabled = false;
  }
  googleSignInBtn.classList.toggle("hidden", !googleSignInEnabled);

  const params = new URLSearchParams(window.location.search);
  const verificationToken = params.get("verify");
  passwordResetToken = params.get("reset");
  const googleError = params.get("auth_error") === "google";
  if (verificationToken) {
    try {
      const data = await authRequest("/api/auth/verification/confirm", {
        token: verificationToken,
      });
      openAuthModal("login", data.message);
    } catch (error) {
      openAuthModal("login", error.message);
    }
    params.delete("verify");
  } else if (passwordResetToken) {
    openAuthModal("reset-confirm");
    params.delete("reset");
  } else if (googleError) {
    openAuthModal("login", "Google sign-in could not be completed. Please try again.");
    params.delete("auth_error");
  }
  if (verificationToken || passwordResetToken || googleError) {
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }
  if (currentUser) await loadSessions();
}

function updateAuthUI() {
  const signedIn = Boolean(currentUser);
  authOpenBtn.classList.toggle("hidden", signedIn);
  accountMenu.classList.toggle("hidden", !signedIn);
  if (signedIn) {
    accountEmail.textContent = currentUser.email;
  }
}

function openAuthModal(mode = "login", message = "") {
  setAuthMode(mode);
  authModal.classList.remove("hidden");
  showAuthMessage(message);
}

function setAuthMode(mode) {
  const modes = {
    login: ["Sign in", "Sign in to ask questions and access your conversations.", "Sign in"],
    register: ["Create account", "Create an account to start researching the Constitution.", "Create account"],
    resend: ["Verify your email", "Enter your email and we’ll resend the verification link if needed.", "Resend email"],
    reset: ["Reset password", "Enter your email and we’ll send a password reset link if an account exists.", "Send reset link"],
    "reset-confirm": ["Choose a new password", "Set a new password for your account.", "Update password"],
  };
  const [title, description, buttonLabel] = modes[mode] || modes.login;
  authForm.dataset.mode = mode;
  authTitle.textContent = title;
  authDescription.textContent = description;
  authSubmitBtn.textContent = buttonLabel;

  const needsEmail = mode !== "reset-confirm";
  const needsPassword = mode === "login" || mode === "register" || mode === "reset-confirm";
  authEmailField.classList.toggle("hidden", !needsEmail);
  authPasswordField.classList.toggle("hidden", !needsPassword);
  authEmail.required = needsEmail;
  authPassword.required = needsPassword;
  authPassword.autocomplete = mode === "login" ? "current-password" : "new-password";
  authPassword.minLength = mode === "login" ? 1 : 12;

  googleSignInBtn.classList.toggle(
    "hidden",
    !googleSignInEnabled || (mode !== "login" && mode !== "register"),
  );
  createAccountBtn.classList.toggle("hidden", mode !== "login");
  loginLinkBtn.classList.toggle("hidden", mode === "login");
  resendVerificationBtn.classList.toggle("hidden", mode !== "login" && mode !== "register");
  forgotPasswordBtn.classList.toggle("hidden", mode !== "login");
  showAuthMessage("");
}

function showAuthMessage(message) {
  authMessage.textContent = message;
  authMessage.classList.toggle("hidden", !message);
}

async function authRequest(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || data.detail || "The request could not be completed.");
  }
  return data;
}

async function submitAuthForm(event) {
  event.preventDefault();
  const mode = authForm.dataset.mode;
  const email = authEmail.value.trim();
  const password = authPassword.value;
  authSubmitBtn.disabled = true;
  try {
    if (mode === "login") {
      const data = await authRequest("/api/auth/login", { email, password });
      currentUser = data.user;
      updateAuthUI();
      await loadSessions();
      authModal.classList.add("hidden");
      showToast("Signed in.");
      return;
    }

    let path;
    let body;
    if (mode === "register") {
      path = "/api/auth/register";
      body = { email, password };
    } else if (mode === "resend") {
      path = "/api/auth/verification/resend";
      body = { email };
    } else if (mode === "reset") {
      path = "/api/auth/password-reset/request";
      body = { email };
    } else {
      path = "/api/auth/password-reset/confirm";
      body = { token: passwordResetToken, password };
    }
    const data = await authRequest(path, body);
    showAuthMessage(data.message);
    if (mode === "reset-confirm") {
      passwordResetToken = null;
      setAuthMode("login");
      showAuthMessage(data.message);
    }
  } catch (error) {
    showAuthMessage(error.message || "The request could not be completed.");
  } finally {
    authSubmitBtn.disabled = false;
  }
}

// Populate Chapter dropdown in search bar
function populateChapterSelect() {
  CONSTITUTION_CHAPTERS.forEach((ch) => {
    const opt = document.createElement("option");
    opt.value = ch.num;
    opt.textContent = `Chapter ${ch.num}: ${ch.title}`;
    chapterSelect.appendChild(opt);
  });
}

// Select Chapter
function selectChapter(chapterNum) {
  selectedChapterFilter = chapterNum;
  chapterSelect.value = chapterNum;

  // Close mobile sidebar if open
  sidebar.classList.remove("open");
}

// Check Backend Connectivity
async function checkBackendHealth() {
  try {
    statusDot.className = "status-dot status-checking";
    statusText.textContent = "Checking system...";

    const res = await fetch("/api/health/status", { signal: AbortSignal.timeout(4000) });
    if (!res.ok) {
      const liveRes = await fetch("/api/health/live", { signal: AbortSignal.timeout(3000) });
      if (liveRes.ok) {
        setHealthStatus(true, "BFF Online (FastAPI standby)");
        return;
      }
      throw new Error("Health check failed");
    }

    const data = await res.json();
    if (data.bff === "ok" && data.fastApi === "ok") {
      setHealthStatus(true, "BFF & Core RAG Online");
    } else if (data.bff === "ok") {
      setHealthStatus(true, "BFF Online (Waiting for API)");
    } else {
      setHealthStatus(false, "Service Degraded");
    }
  } catch (err) {
    try {
      const live = await fetch("/api/health/live");
      if (live.ok) {
        setHealthStatus(true, "BFF Online");
        return;
      }
    } catch {
      // Offline
    }
    setHealthStatus(false, "Backend Unreachable");
  }
}

function setHealthStatus(isOnline, message) {
  statusDot.className = isOnline ? "status-dot status-online" : "status-dot status-offline";
  statusText.textContent = message;
}

// Event Listeners
function attachEventListeners() {
  // Query submission
  queryForm.addEventListener("submit", handleSubmit);
  authOpenBtn.addEventListener("click", () => openAuthModal("login"));
  authForm.addEventListener("submit", submitAuthForm);
  closeAuthBtn.addEventListener("click", () => authModal.classList.add("hidden"));
  authModal.addEventListener("click", (event) => {
    if (event.target === authModal) authModal.classList.add("hidden");
  });
  googleSignInBtn.addEventListener("click", () => {
    window.location.assign("/api/auth/google");
  });
  createAccountBtn.addEventListener("click", () => setAuthMode("register"));
  loginLinkBtn.addEventListener("click", () => setAuthMode("login"));
  resendVerificationBtn.addEventListener("click", () => setAuthMode("resend"));
  forgotPasswordBtn.addEventListener("click", () => setAuthMode("reset"));
  logoutBtn.addEventListener("click", async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      currentUser = null;
      currentSessionId = null;
      sessionTurnCount = 0;
      currentConversationMessages = [];
      updateAuthUI();
      updateConversationUI();
      clearConversationView();
      renderSessionList([]);
      resultsSection.classList.add("hidden");
      showToast("Signed out.");
    } catch (error) {
      showError("Sign Out Failed", error.message || "Unable to sign out.");
    }
  });

  // Keyboard shortcut Ctrl+Enter / Cmd+Enter
  queryInput.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      queryForm.dispatchEvent(new Event("submit"));
    }
  });

  // Chapter dropdown change
  chapterSelect.addEventListener("change", (e) => {
    selectChapter(e.target.value);
  });

  // Reset conversation button
  if (resetSessionBtn) {
    resetSessionBtn.addEventListener("click", startNewChat);
  }
  newChatBtn.addEventListener("click", startNewChat);

  // Clear button
  clearBtn.addEventListener("click", () => {
    queryInput.value = "";
    queryInput.focus();
    hideError();
  });

  // Suggested questions chips
  suggestionsContainer.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (chip && chip.dataset.query) {
      queryInput.value = chip.dataset.query;
      queryForm.dispatchEvent(new Event("submit"));
    }
  });

  // Dismiss Error
  dismissErrorBtn.addEventListener("click", hideError);

  // Mobile sidebar controls
  openSidebarBtn.addEventListener("click", () => sidebar.classList.add("open"));
  closeSidebarBtn.addEventListener("click", () => sidebar.classList.remove("open"));

  // Help Modal controls
  helpModalBtn.addEventListener("click", () => helpModal.classList.remove("hidden"));
  closeHelpBtn.addEventListener("click", () => helpModal.classList.add("hidden"));
  confirmHelpBtn.addEventListener("click", () => helpModal.classList.add("hidden"));
  helpModal.addEventListener("click", (e) => {
    if (e.target === helpModal) helpModal.classList.add("hidden");
  });

  // Escape key closes modals
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      helpModal.classList.add("hidden");
      authModal.classList.add("hidden");
      sidebar.classList.remove("open");
    }
  });
}

// Handle Query Submission
async function handleSubmit(e) {
  e.preventDefault();
  const query = queryInput.value.trim();
  if (!query) return;
  if (!currentUser) {
    openAuthModal("login", "Sign in or create an account to ask a question.");
    return;
  }

  hideError();
  setLoading(true);
  resultsSection.classList.add("hidden");

  const payload = {
    query: query,
    chapter: selectedChapterFilter || null,
    session_id: currentSessionId || null
  };

  try {
    updateLoadingStep("Retrieving constitutional context & semantic embeddings...");

    const response = await fetch("/api/query", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
      if (response.status === 401) {
        currentUser = null;
        updateAuthUI();
        openAuthModal("login", "Your session expired. Sign in again to continue.");
      }
      let detailMsg = "An unexpected error occurred.";
      if (typeof data.detail === "string") {
        detailMsg = data.detail;
      } else if (data.message) {
        detailMsg = Array.isArray(data.message) ? data.message.join(", ") : data.message;
      }
      throw new Error(detailMsg);
    }

    currentResponseData = data;
    if (queryInput.value.trim() === query) {
      queryInput.value = "";
      queryInput.focus();
    }
    await renderResults(data, query);
  } catch (error) {
    showError(
      "Query Execution Error",
      error.message || "Failed to communicate with the constitutional intelligence service."
    );
  } finally {
    setLoading(false);
  }
}

// Loading indicator controller
function setLoading(isLoading) {
  submitBtn.disabled = isLoading;
  if (isLoading) {
    loadingState.classList.remove("hidden");
    loadingStageText.textContent = "Searching constitutional clauses...";
  } else {
    loadingState.classList.add("hidden");
  }
}

function updateLoadingStep(stepMsg) {
  loadingStageText.textContent = stepMsg;
}

// Render Results View
async function renderResults(data, submittedQuery) {
  resultsSection.classList.remove("hidden");
  answerCard.classList.remove("hidden");

  // Format and render answer in clear, highly readable format
  const answerObj = data.answer || {};
  const rawAnswer = answerObj.answer || "No response generated.";
  answerText.innerHTML = formatLegalText(rawAnswer);

  // Render verified citation chips
  citationsList.innerHTML = "";
  const citations = answerObj.citations || [];
  if (citations.length === 0) {
    citationsList.innerHTML = `<span style="font-size:12px;color:var(--text-dim);">No citations extracted.</span>`;
  } else {
    citations.forEach((cit) => {
      const badge = document.createElement("span");
      badge.className = "citation-badge";
      badge.innerHTML = `<span>📜</span> ${cit}`;
      citationsList.appendChild(badge);
    });
  }

  // Render timing & stats metrics
  const timing = data.timing || {};
  metricRetrieval.textContent = `${timing.retrieval_ms != null ? timing.retrieval_ms : "--"} ms`;
  metricGeneration.textContent = `${timing.generation_ms != null ? timing.generation_ms : "--"} ms`;
  metricTotal.textContent = `${timing.total_ms != null ? timing.total_ms : "--"} ms`;
  metricSources.textContent = `${data.sources ? data.sources.length : 0} clauses`;
  metricRequestId.textContent = data.request_id ? data.request_id.slice(0, 8) : "--";

  // Multi-turn conversational session tracking
  if (data.session_id) {
    currentSessionId = data.session_id;
  }
  if (Array.isArray(data.history)) {
    const newMessages = data.history.slice(-2);
    currentConversationMessages = currentConversationMessages.length
      ? [...currentConversationMessages, ...newMessages]
      : data.history;
  } else {
    currentConversationMessages.push(
      { role: "user", content: submittedQuery, citations: [] },
      { role: "assistant", content: rawAnswer, citations },
    );
  }
  sessionTurnCount = currentConversationMessages.filter((message) => message.role === "user").length;
  renderTranscript(currentConversationMessages.slice(0, -1));
  updateConversationUI();
  await loadSessions();

  // Smooth scroll to results
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderTranscript(messages) {
  conversationTranscript.replaceChildren();
  conversationTranscript.classList.toggle("hidden", messages.length === 0);
  messages.forEach((message) => {
    const bubble = document.createElement("article");
    const isAssistant = message.role === "assistant";
    bubble.className = `chat-message ${isAssistant ? "chat-message-assistant" : "chat-message-user"}`;

    const label = document.createElement("span");
    label.className = "chat-message-label";
    label.textContent = isAssistant ? "Ghana Law Companion" : "You";
    bubble.appendChild(label);

    const content = document.createElement("div");
    content.className = "chat-message-content";
    if (isAssistant) {
      content.innerHTML = formatLegalText(message.content);
    } else {
      content.textContent = message.content;
    }
    bubble.appendChild(content);

    if (isAssistant && message.citations && message.citations.length) {
      const citationLine = document.createElement("div");
      citationLine.className = "chat-message-citations";
      citationLine.textContent = `Citations: ${message.citations.join(", ")}`;
      bubble.appendChild(citationLine);
    }
    conversationTranscript.appendChild(bubble);
  });
}

// Update UI to reflect multi-turn conversation status
function updateConversationUI() {
  if (sessionTurnCount > 0 && conversationIndicator) {
    conversationIndicator.classList.remove("hidden");
    if (conversationTurnCount) {
      conversationTurnCount.textContent = sessionTurnCount;
    }
    queryInput.placeholder = "Ask a contextual follow-up (e.g. 'Does that exception apply to non-citizens?')...";
  } else if (conversationIndicator) {
    conversationIndicator.classList.add("hidden");
    queryInput.placeholder = "E.g., What are the valid grounds for restricting personal liberty under Article 14?";
  }
}

function clearConversationView() {
  conversationTranscript.replaceChildren();
  conversationTranscript.classList.add("hidden");
  answerCard.classList.remove("hidden");
}

async function startNewChat() {
  currentSessionId = null;
  sessionTurnCount = 0;
  currentConversationMessages = [];
  updateConversationUI();
  clearConversationView();
  resultsSection.classList.add("hidden");
  queryInput.value = "";
  queryInput.focus();
  if (window.matchMedia("(max-width: 900px)").matches) {
    sidebar.classList.remove("open");
  }
  await loadSessions();
  showToast("New chat started. Your previous conversations are saved.");
}

async function fetchSessions() {
  if (!currentUser) return [];
  const response = await fetch("/api/sessions");
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Unable to load your conversations.");
  }
  return data;
}

async function loadSessions() {
  try {
    renderSessionList(await fetchSessions());
  } catch (error) {
    renderSessionList([], error.message || "Unable to load your conversations.");
  }
}

function renderSessionList(sessions, errorMessage = "") {
  sessionList.replaceChildren();
  if (!currentUser) {
    appendSessionListMessage("Sign in to save your conversations.");
    return;
  }
  if (errorMessage) {
    appendSessionListMessage(errorMessage);
    return;
  }
  if (!sessions.length) {
    appendSessionListMessage("Your conversations will appear here.");
    return;
  }

  sessions.forEach((session) => {
    const row = document.createElement("div");
    row.className = `session-row${session.session_id === currentSessionId ? " active" : ""}`;

    const openButton = document.createElement("button");
    openButton.className = "session-open-btn";
    openButton.type = "button";
    openButton.textContent = session.title || "Previous conversation";
    openButton.title = session.title || "Previous conversation";
    openButton.addEventListener("click", () => openConversation(session.session_id));

    const deleteButton = document.createElement("button");
    deleteButton.className = "session-delete-btn";
    deleteButton.type = "button";
    deleteButton.textContent = "×";
    deleteButton.title = "Delete conversation";
    deleteButton.setAttribute("aria-label", `Delete ${session.title || "conversation"}`);
    deleteButton.addEventListener("click", () =>
      deleteConversation(session.session_id, session.title || "this conversation"),
    );

    row.append(openButton, deleteButton);
    sessionList.appendChild(row);
  });
}

function appendSessionListMessage(message) {
  const empty = document.createElement("p");
  empty.className = "session-list-empty";
  empty.textContent = message;
  sessionList.appendChild(empty);
}

async function openConversation(sessionId) {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.message || "Unable to open this conversation.");
    }
    currentSessionId = data.session_id;
    currentConversationMessages = Array.isArray(data.messages) ? data.messages : [];
    sessionTurnCount = currentConversationMessages.filter((message) => message.role === "user").length;
    queryInput.value = "";
    updateConversationUI();
    renderTranscript(currentConversationMessages);
    answerCard.classList.add("hidden");
    resultsSection.classList.toggle("hidden", currentConversationMessages.length === 0);
    await loadSessions();
    if (window.matchMedia("(max-width: 900px)").matches) {
      sidebar.classList.remove("open");
    }
    resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    showError("Conversation Failed", error.message || "Unable to open this conversation.");
  }
}

async function deleteConversation(sessionId, title) {
  if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;

  try {
    const response = await fetch(`/api/session/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.message || "Unable to delete this conversation.");
    }
    if (currentSessionId === sessionId) {
      currentSessionId = null;
      currentConversationMessages = [];
      sessionTurnCount = 0;
      updateConversationUI();
      clearConversationView();
      resultsSection.classList.add("hidden");
    }
    await loadSessions();
    showToast("Conversation deleted.");
  } catch (error) {
    showError("Delete Failed", error.message || "Unable to delete this conversation.");
  }
}

/**
 * Intelligent Legal Text Formatter
 * Formats legal answers into highly readable, structured layouts:
 * - Direct answers ("Yes.", "No.") highlighted in a dedicated verdict banner with core finding.
 * - Clear paragraph breaks between general rules, provisions, and subsequent restrictions/exceptions.
 * - Semicolon-delimited lists (e.g. "namely: A; B; C") transformed into structured bullet points.
 * - Comma-delimited lists following list triggers transformed into structured bullet points.
 * - Lettered listings: (a)..., (b)... transformed into structured lists.
 * - Highlights statutory citations: "Article X(Y)", "Chapter Z", and "Clause N".
 * - Eliminates stray punctuation artifacts.
 */
function formatLegalText(text) {
  if (!text) return "";

  // 1. Normalize spaces, non-breaking spaces, and non-breaking hyphens
  let content = text
    .replace(/[\u202f\u00a0]/g, " ")
    .replace(/\u2011/g, "-")
    .replace(/\r\n/g, "\n")
    .trim();

  // 2. Extract direct affirmative/negative verdict if present at start
  let directVerdictHtml = "";
  const verdictPrefixMatch = content.match(/^(Yes|No)\.\s*/i);
  if (verdictPrefixMatch) {
    const isAffirmative = verdictPrefixMatch[1].toLowerCase() === "yes";
    const badgeClass = isAffirmative ? "verdict-yes" : "verdict-no";
    const badgeText = isAffirmative ? "YES" : "NO";
    const badgeIcon = isAffirmative ? "✓" : "✕";

    content = content.slice(verdictPrefixMatch[0].length).trim();

    // The first sentence becomes the core constitutional finding
    const firstPeriodIdx = content.indexOf(".");
    if (firstPeriodIdx !== -1 && firstPeriodIdx < 250) {
      const leadSentence = content.slice(0, firstPeriodIdx).trim();
      content = content.slice(firstPeriodIdx + 1).trim();

      directVerdictHtml = `
        <div class="direct-answer-callout ${badgeClass}">
          <div class="callout-header">
            <span class="verdict-pill"><span class="verdict-icon">${badgeIcon}</span> ${badgeText}</span>
            <span class="callout-label">Direct Constitutional Finding</span>
          </div>
          <p class="callout-text">${highlightLegalTerms(escapeHtml(leadSentence))}.</p>
        </div>
      `;
    } else {
      directVerdictHtml = `
        <div class="direct-answer-callout ${badgeClass}">
          <span class="verdict-pill"><span class="verdict-icon">${badgeIcon}</span> ${badgeText}</span>
        </div>
      `;
    }
  }

  // 3. Separate sentence transitions into clear paragraphs
  content = content.replace(/([.!?])\s+(However|Furthermore|Additionally|In addition|Specifically|Under Article|Article\s+\d+|Nevertheless|Subject to)/g, "$1\n\n$2");

  // 4. Transform semicolon lists into bullets
  content = formatSemicolonLists(content);

  // 5. Transform comma lists following list triggers into bullets
  content = formatCommaSeparatedLists(content);

  // 6. Transform lettered listings (a)... (b)... into bullets
  content = formatLetteredListings(content);

  // 7. Parse lines into structured HTML blocks
  const lines = content.split("\n");
  const htmlBlocks = directVerdictHtml ? [directVerdictHtml] : [];
  let currentList = [];

  function flushList() {
    if (currentList.length > 0) {
      htmlBlocks.push(`
        <ul class="legal-bullet-list">
          ${currentList.map(item => `<li><span class="bullet-icon">⚖️</span><span>${item}</span></li>`).join("\n")}
        </ul>
      `);
      currentList = [];
    }
  }

  for (let rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === ".") {
      flushList();
      continue;
    }

    // Check if line is a bullet point (- or * or •)
    const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      let itemText = bulletMatch[1].trim();
      itemText = itemText.replace(/^\([a-z0-9]+\)\s*/i, "");
      itemText = itemText.replace(/^(?:and|or)\s+/i, "");
      if (itemText.length > 0) {
        itemText = itemText.charAt(0).toUpperCase() + itemText.slice(1);
      }
      currentList.push(highlightLegalTerms(escapeHtml(itemText)));
      continue;
    }

    // Check if line is a numbered list (e.g. 1. or 2.)
    const numberMatch = line.match(/^(\d+)\.\s+(.*)$/);
    if (numberMatch) {
      flushList();
      htmlBlocks.push(`
        <div class="legal-numbered-item">
          <span class="num-badge">${numberMatch[1]}</span>
          <span class="num-text">${highlightLegalTerms(escapeHtml(numberMatch[2]))}</span>
        </div>
      `);
      continue;
    }

    flushList();
    const formattedParagraph = highlightLegalTerms(escapeHtml(line));
    htmlBlocks.push(`<p class="legal-paragraph">${formattedParagraph}</p>`);
  }

  flushList();
  return htmlBlocks.join("\n");
}

// Transforms "namely: A; B; C; and D." into bullet points
function formatSemicolonLists(text) {
  const triggerRegex = /(namely|including|the following(?: public offices)?|following cases|restricted from|exceptions):?:?\s*([^.\n]+(?:;[^.\n]+)+)\.?/i;
  let match = text.match(triggerRegex);

  if (match) {
    const trigger = match[1].replace(/:+$/, "");
    const rawList = match[2];

    const items = rawList
      .split(/;\s*/)
      .map(item => item.replace(/^(?:and|or)\s+/i, "").replace(/[.;]+$/, "").trim())
      .filter(item => item.length > 0)
      .map(item => item.charAt(0).toUpperCase() + item.slice(1));

    if (items.length > 1) {
      const bulletItems = items.map(item => `- ${item}`).join("\n");
      const replacement = `${trigger}:\n${bulletItems}\n`;
      text = text.replace(match[0], replacement);
    }
  }

  return text;
}

// Transforms comma lists following explicit list triggers into bullet points
function formatCommaSeparatedLists(text) {
  if (text.includes("\n- ") || text.includes(";")) {
    return text;
  }

  const triggerRegex = /(cannot be appointed as|restricted from being appointed (?:as|to)|disqualified from holding(?: the)? offices? (?:of)?|prohibited from being appointed as|namely|such as|the following(?: public offices)?):?:?\s+([^.]+)/i;
  let match = text.match(triggerRegex);

  if (match && match[2].includes(",")) {
    const trigger = match[1].replace(/:+$/, "");
    const rawList = match[2];

    const items = rawList
      .split(/,\s+(?:and\s+|or\s+)?/)
      .map(item => item.replace(/^(?:an|a|the)\s+/i, "").replace(/^(?:and|or)\s+/i, "").replace(/[.;]+$/, "").trim())
      .filter(item => item.length > 2)
      .map(item => item.charAt(0).toUpperCase() + item.slice(1));

    if (items.length >= 3) {
      const bulletItems = items.map(item => `- ${item}`).join("\n");
      const replacement = `${trigger}:\n${bulletItems}\n`;
      text = text.replace(match[0], replacement);
    }
  }

  return text;
}

// Transforms "(a) ... (b) ... (c) ..." or "(i) ... (ii) ..." into bullet points
function formatLetteredListings(text) {
  if (/\([a-z0-9]\)/i.test(text) && !text.includes("\n- ")) {
    const matches = text.match(/\([a-z0-9]\)/gi);
    if (matches && matches.length >= 2) {
      text = text.replace(/\s*\(([a-z0-9])\)\s*/gi, "\n- ");
    }
  }
  return text;
}

// Highlights Article, Chapter, Clause, and Section references with distinct visual tags
function highlightLegalTerms(escapedText) {
  // Bold **markdown**
  escapedText = escapedText.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");

  // Highlight statutory references like Article 8(1), Article 14, Chapter 3
  escapedText = escapedText.replace(
    /\b(Article\s+\d+(?:\([0-9a-zA-Z]+\))*)/gi,
    '<strong class="statute-ref">$1</strong>'
  );
  escapedText = escapedText.replace(
    /\b(Chapter\s+\d+)/gi,
    '<strong class="chapter-ref">$1</strong>'
  );
  escapedText = escapedText.replace(
    /\b(Clause\s+\d+(?:\([0-9a-zA-Z]+\))*)/gi,
    '<strong class="statute-ref">$1</strong>'
  );
  escapedText = escapedText.replace(
    /\b(Section\s+\d+)/gi,
    '<strong class="statute-ref">$1</strong>'
  );

  return escapedText;
}

// Helper: Escape HTML
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// Toast notification
function showToast(message) {
  toast.textContent = message;
  toast.classList.remove("hidden");
  setTimeout(() => {
    toast.classList.add("hidden");
  }, 2800);
}

// Error Banner controls
function showError(title, message) {
  errorTitle.textContent = title;
  errorMessage.textContent = message;
  errorBanner.classList.remove("hidden");
}

function hideError() {
  errorBanner.classList.add("hidden");
}
