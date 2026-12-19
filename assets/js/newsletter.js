const signup = document.getElementById("signup-form");
const email = signup.elements.Email;
const submit = signup.querySelector("button");
const statusLine = signup.querySelector('[role="status"]');

signup.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;

  submit.disabled = true;
  email.readOnly = true;
  statusLine.textContent = "Envoi en cours…";
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 15000);
  try {
    const response = await fetch(signup.action, {
      method: "POST",
      body: new FormData(signup),
      credentials: "omit",
      signal: request.signal,
    });
    if (!response.ok) throw new Error("Inscription non confirmée");
    signup.reset();
    statusLine.textContent = "Merci, votre inscription est enregistrée.";
  } catch {
    statusLine.textContent = "Inscription non confirmée. Vérifiez votre connexion et réessayez.";
  } finally {
    clearTimeout(timeout);
    email.readOnly = false;
    submit.disabled = false;
  }
});
