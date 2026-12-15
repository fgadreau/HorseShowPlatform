import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import type { Locale } from "../../lib/i18n";
import { updateOrganizationLogo } from "../../services/supabaseServices";
import type { Organization } from "../../types/domain";

const maxFileSize = 10 * 1024 * 1024;
const maxLogoLength = 512 * 1024;
const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

async function prepareLogo(file: File): Promise<string> {
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("invalid_image");
    let scale = Math.min(1, 800 / Math.max(image.naturalWidth, image.naturalHeight));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("invalid_image");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const result = canvas.toDataURL("image/webp", 0.85);
      if (result.length <= maxLogoLength) return result;
      scale *= 0.75;
    }
    throw new Error("image_too_large");
  } finally {
    URL.revokeObjectURL(source);
  }
}

export function AssociationLogoSettings({ organization, locale, canAdminister, onRefresh }: {
  organization: Organization; locale: Locale; canAdminister: boolean; onRefresh: () => void;
}) {
  const fr = locale === "fr";
  const [savedLogo, setSavedLogo] = useState(organization.logo_url);
  const [logo, setLogo] = useState(organization.logo_url);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    setLogo((current) => current === savedLogo ? organization.logo_url : current);
    setSavedLogo(organization.logo_url);
  }, [organization.logo_url]);

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(""); setSuccess("");
    if (!allowedTypes.has(file.type)) {
      setError(fr ? "Choisissez une image PNG, JPEG ou WebP." : "Choose a PNG, JPEG or WebP image.");
      return;
    }
    if (file.size > maxFileSize) {
      setError(fr ? "L’image doit faire 10 Mo ou moins." : "The image must be 10 MB or smaller.");
      return;
    }
    setBusy(true);
    try { setLogo(await prepareLogo(file)); }
    catch { setError(fr ? "Impossible de lire cette image. Essayez un autre fichier." : "Could not read this image. Try another file."); }
    finally { setBusy(false); }
  }

  async function save() {
    setBusy(true); setError(""); setSuccess("");
    try {
      await updateOrganizationLogo(organization.id, logo);
      setSavedLogo(logo);
      setSuccess(fr ? "Logo enregistré." : "Logo saved.");
      onRefresh();
    } catch {
      setError(fr ? "Impossible d’enregistrer le logo. Vérifiez vos permissions et réessayez." : "Could not save the logo. Check your permissions and try again.");
    } finally { setBusy(false); }
  }

  return <div className="association-logo-settings">
    <div>
      <h3>{fr ? "Logo de l’association" : "Association logo"}</h3>
      <p>{fr ? "Ce logo est partagé avec ShowScore et apparaît notamment sur les documents du concours." : "This logo is shared with ShowScore and appears on show documents."}</p>
    </div>
    <div className="association-logo-preview">{logo ? <img src={logo} alt={fr ? `Logo de ${organization.name}` : `${organization.name} logo`} /> : <span>{fr ? "Aucun logo" : "No logo"}</span>}</div>
    {canAdminister ? <>
      <label>{fr ? "Choisir une image" : "Choose an image"}
        <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event) => void selectFile(event)} />
        <span className="input-help">PNG, JPEG, WebP · {fr ? "10 Mo maximum" : "10 MB maximum"}</span>
      </label>
      <div className="row-actions">
        <button className="primary-button" type="button" disabled={busy || logo === savedLogo} onClick={() => void save()}>{fr ? "Enregistrer le logo" : "Save logo"}</button>
        {logo ? <button className="secondary-button" type="button" disabled={busy} onClick={() => { setLogo(null); setError(""); setSuccess(""); }}>{fr ? "Retirer le logo" : "Remove logo"}</button> : null}
        {logo !== savedLogo ? <button className="secondary-button" type="button" disabled={busy} onClick={() => { setLogo(savedLogo); setError(""); setSuccess(""); }}>{fr ? "Annuler" : "Cancel"}</button> : null}
      </div>
    </> : <p>{fr ? "Seuls les administrateurs peuvent modifier le logo." : "Only administrators can change the logo."}</p>}
    {error ? <p role="alert">{error}</p> : null}
    {success ? <p role="status">{success}</p> : null}
  </div>;
}
