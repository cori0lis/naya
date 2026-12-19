const signup = document.getElementById("signup-form");
const email = signup.elements.Email;
const submit = signup.querySelector("button");
const statusLine = signup.querySelector('[role="status"]');
const error = document.getElementById("email-error");

// Keep native validation without JavaScript. Show one persistent error with it.
email.addEventListener("invalid", (event) => {
  event.preventDefault();
  email.setAttribute("aria-invalid", "true");
  statusLine.textContent = "";
  error.textContent = email.validity.valueMissing
    ? "Indiquez votre adresse e-mail."
    : "Utilisez une adresse au format vous@exemple.fr.";
  email.focus();
});

email.addEventListener("input", () => {
  email.removeAttribute("aria-invalid");
  error.textContent = "";
  statusLine.textContent = "";
});

signup.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (email.readOnly) return;

  // Keep the submit button focused during the request.
  submit.setAttribute("aria-disabled", "true");
  email.readOnly = true;
  statusLine.removeAttribute("data-error");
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
    statusLine.dataset.error = "";
    statusLine.textContent = "Inscription non confirmée. Vérifiez votre connexion et réessayez.";
  } finally {
    clearTimeout(timeout);
    email.readOnly = false;
    submit.removeAttribute("aria-disabled");
  }
});
