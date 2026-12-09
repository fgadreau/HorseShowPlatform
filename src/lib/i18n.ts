import billingDocumentTranslations from './billingDocumentTranslations.json';
export type Locale = "fr" | "en";

export function getInitialLocale(): Locale {
  const saved = localStorage.getItem("horseshow.locale");

  if (saved === "fr" || saved === "en") {
    return saved;
  }

  return navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en";
}

export function saveLocale(locale: Locale) {
  localStorage.setItem("horseshow.locale", locale);
}

export const translations = {
  fr: {
    billingDocument: billingDocumentTranslations.fr,
    auth: {
      accountType: "Type de compte",
      accountTypes: {
        admin: "Administrateur",
        agent: "Agent",
        owner: "Propriétaire",
        secretary: "Secrétaire",
      },
      checkEmail: "Compte créé. Vérifie ton courriel si la confirmation est activée.",
      continueWithGoogle: "Continuer avec Google",
      createAccount: "Créer un compte",
      email: "Courriel",
      firstName: "Prénom",
      googleError: "La connexion avec Google n’a pas abouti. Réessayez ou utilisez votre courriel.",
      googleInvitationHint: "Choisissez le compte Google qui utilise l’adresse de votre invitation.",
      lastName: "Nom",
      orUseEmail: "ou avec votre courriel",
      password: "Mot de passe",
      phone: "Téléphone",
      signIn: "Connexion",
      working: "En cours",
    },
    common: {
      noOrganization: "Aucune association",
      refresh: "Rafraîchir",
      signOut: "Déconnexion",
    },
    nav: {
      association: "Association",
      backNumbers: "Dossards",
      billing: "Finance",
      blocks: "Horaire",
      entries: "Inscriptions",
      health: "Santé",
      myEntries: "Mes inscriptions",
      tickets: "Billetterie",
      myTickets: "Mes billets",
      myBackNumbers: "Mes dossards",
      myHorses: "Mes chevaux",
      myOverview: "Tableau de bord",
      myProfile: "Mon profil",
      myInvoices: "Mes comptes",
      myRiders: "Mes cavaliers",
      myStalls: "Mes réservations",
      mySpace: "Mon espace",
      notifications: "Notifications",
      overview: "Vue d'ensemble",
      people: "Répertoire",
      programs: "Programmes",
      results: "Résultats",
      reports: "Rapports",
      scoring: "Pointage",
      settings: "Paramètres",
      shows: "Concours",
      stalls: "Réservations",
    },
    shell: {
      associationOnly: "Visible aux admins et secrétaires de l'association.",
      productName: "Horse Show Platform",
      workspace: "Opérations MVP",
    },
  },
  en: {
    billingDocument: billingDocumentTranslations.en,
    auth: {
      accountType: "Account type",
      accountTypes: {
        admin: "Administrator",
        agent: "Agent",
        owner: "Owner",
        secretary: "Secretary",
      },
      checkEmail: "Account created. Check your email if confirmation is enabled.",
      continueWithGoogle: "Continue with Google",
      createAccount: "Create account",
      email: "Email",
      firstName: "First name",
      googleError: "Google sign-in did not complete. Try again or use your email address.",
      googleInvitationHint: "Choose the Google account that uses the email address on your invitation.",
      lastName: "Last name",
      orUseEmail: "or use your email",
      password: "Password",
      phone: "Phone",
      signIn: "Sign in",
      working: "Working",
    },
    common: {
      noOrganization: "No organization",
      refresh: "Refresh",
      signOut: "Sign out",
    },
    nav: {
      association: "Association",
      backNumbers: "Back numbers",
      billing: "Finance",
      blocks: "Schedule",
      entries: "Entries",
      health: "Health",
      myEntries: "My entries",
      tickets: "Ticket sales",
      myTickets: "My tickets",
      myBackNumbers: "My back numbers",
      myHorses: "My horses",
      myOverview: "Dashboard",
      myProfile: "My profile",
      myInvoices: "My accounts",
      myRiders: "My riders",
      myStalls: "My reservations",
      mySpace: "My space",
      notifications: "Notifications",
      overview: "Overview",
      people: "Directory",
      programs: "Programs",
      results: "Results",
      reports: "Reports",
      scoring: "Scoring",
      settings: "Settings",
      shows: "Shows",
      stalls: "Reservations",
    },
    shell: {
      associationOnly: "Visible to association admins and secretaries.",
      productName: "Horse Show Platform",
      workspace: "MVP Operations",
    },
  },
} as const;

export type Translation = (typeof translations)[Locale];
