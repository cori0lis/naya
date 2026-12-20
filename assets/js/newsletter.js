const signup = document.getElementById("signup-form");
const email = signup.elements.Email;
const submit = signup.querySelector("button");
const statusLine = signup.querySelector('[role="status"]');
const error = document.getElementById("email-error");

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
  if (!signup.hasAttribute("data-subscribe")) {
    statusLine.textContent = "Format valide. Mode test : aucune adresse envoyée.";
    return;
  }
  submit.setAttribute("aria-disabled", "true");
  email.readOnly = true;
  error.textContent = "";
  statusLine.textContent = "Envoi en cours…";
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 15000);
  try {
    const response = await fetch(signup.action, {
      method: "POST",
      body: new FormData(signup),
      credentials: "omit",
      redirect: "error",
      signal: request.signal,
    });
    if (request.signal.aborted) throw new Error();
    if (!response.ok) {
      statusLine.textContent = "";
      error.textContent = response.status === 400 || response.status === 422
        ? "Adresse refusée. Vérifiez le format de votre adresse."
        : "Service indisponible. Réessayez plus tard.";
      return;
    }
    signup.reset();
    statusLine.textContent = "Merci, votre inscription est enregistrée.";
  } catch {
    statusLine.textContent = "";
    error.textContent = request.signal.aborted
      ? "Délai dépassé. L’inscription est incertaine. Vérifiez vos e-mails avant un nouvel essai."
      : "Connexion interrompue. Vérifiez vos e-mails avant un nouvel essai.";
  } finally {
    clearTimeout(timeout);
    email.readOnly = false;
    submit.removeAttribute("aria-disabled");
  }
});
submit.disabled = false;
