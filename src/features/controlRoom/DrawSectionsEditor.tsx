import { useEffect, useState } from "react";
import { ModalDialog } from "../../components/ui";
import type { Locale } from "../../lib/i18n";
import { assignDrawSections, type DrawSection } from "../../services/drawSections";
import { getSectionRunCandidates } from "../../services/showScoreAdapters";
import { loadBlockDrawSections, saveBlockDrawSections } from "../../services/supabaseServices";
import type { Block, ClassRecord, Contact, Entry, Horse } from "../../types/domain";

type Config = NonNullable<Block["draw_section_config"]>;

export function DrawSectionsEditor({ block, classes, entries, horses, contacts, locale, onClose, onSaved, loadConfig = loadBlockDrawSections, saveConfig = saveBlockDrawSections }: {
  block: Block; classes: ClassRecord[]; entries: Entry[]; horses: Horse[]; contacts: Contact[]; locale: Locale;
  onClose: () => void; onSaved: (block: Block) => void;
  loadConfig?: typeof loadBlockDrawSections; saveConfig?: typeof saveBlockDrawSections;
}) {
  const text = (fr: string, en: string) => locale === "fr" ? fr : en;
  const [config, setConfig] = useState<Config>(block.draw_section_config ?? { sections: [], overrides: {} });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let active = true;
    loadConfig(block.id).then((value) => { if (active) setConfig(value); }).catch((err) => { if (active) { setLoadFailed(true); setError(err instanceof Error ? err.message : "Erreur"); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [block.id, loadConfig]);
  const blockClasses = classes.filter((item) => item.block_id === block.id);
  const teams = getSectionRunCandidates(block.id, entries, { classes, horses, contacts });
  const assignments = assignDrawSections(config.sections, teams, config.overrides);
  function replaceSection(index: number, section: DrawSection) {
    setConfig((current) => ({ ...current, sections: current.sections.map((item, i) => i === index ? section : item) }));
  }
  async function save() {
    setBusy(true); setError("");
    try {
      if (config.sections.length && teams.some((team) => !assignments.get(team.id)?.sectionId)) {
        throw new Error(text("Attribuez toutes les équipes à une section avant d'enregistrer.", "Assign every team to a section before saving."));
      }
      await saveConfig(block.id, config);
      onSaved({ ...block, draw_section_config: config });
    } catch (err) { setError(err instanceof Error ? err.message : text("Enregistrement impossible.", "Unable to save.")); }
    finally { setBusy(false); }
  }
  return <ModalDialog title={text("Sections du draw", "Draw sections")} eyebrow={block.name} onClose={onClose}>
    <p>{text("Les règles sont appliquées dans l'ordre des sections. Une équipe peut être déplacée manuellement.", "Rules are applied in section order. Teams can be assigned manually.")}</p>
    <div className="stack">{config.sections.map((section, index) => <fieldset className="stack nested-fieldset" key={section.id}>
      <legend>Section {index + 1}</legend>
      <label>{text("Sous-titre", "Subtitle")}<input value={section.subtitle} onChange={(e) => replaceSection(index, { ...section, subtitle: e.target.value })} /></label>
      <p>{text("Classes attribuées automatiquement", "Automatically assigned classes")}</p>
      <div className="draw-section-class-list">{blockClasses.map((item) => <label className="draw-section-class-option" key={item.id}><input type="checkbox" checked={section.classIds.includes(item.id)} onChange={(e) => replaceSection(index, { ...section, classIds: e.target.checked ? [...section.classIds, item.id] : section.classIds.filter((id) => id !== item.id) })} /><span>{item.name}</span></label>)}</div>
      <div className="row-actions">
        <button type="button" disabled={index === 0} onClick={() => setConfig((current) => { const next = [...current.sections]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return { ...current, sections: next }; })}>↑</button>
        <button type="button" disabled={index === config.sections.length - 1} onClick={() => setConfig((current) => { const next = [...current.sections]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; return { ...current, sections: next }; })}>↓</button>
        <button type="button" onClick={() => setConfig((current) => ({ sections: current.sections.filter((item) => item.id !== section.id), overrides: Object.fromEntries(Object.entries(current.overrides).filter(([, id]) => id !== section.id)) }))}>{text("Retirer", "Remove")}</button>
      </div>
    </fieldset>)}</div>
    <button type="button" className="ghost-button" onClick={() => setConfig((current) => ({ ...current, sections: [...current.sections, { id: crypto.randomUUID(), subtitle: "", classIds: [] }] }))}>{text("Ajouter une section", "Add section")}</button>
    {config.sections.length ? <div className="stack"><h3>{text("Répartition des équipes", "Team assignments")}</h3>{teams.map((team) => <label key={team.id}>{team.horse} · {team.rider}<select value={Object.prototype.hasOwnProperty.call(config.overrides, team.id) ? config.overrides[team.id] ?? "unassigned" : "auto"} onChange={(e) => setConfig((current) => { const overrides = { ...current.overrides }; if (e.target.value === "auto") delete overrides[team.id]; else overrides[team.id] = e.target.value; return { ...current, overrides }; })}>
      <option value="auto">{text("Automatique", "Automatic")} · {assignments.get(team.id)?.sectionId ? `Section ${config.sections.findIndex((item) => item.id === assignments.get(team.id)?.sectionId) + 1}` : text("À attribuer", "Unassigned")}</option>
      {config.sections.map((section, index) => <option value={section.id} key={section.id}>Section {index + 1}{section.subtitle ? ` — ${section.subtitle}` : ""}</option>)}
    </select></label>)}</div> : null}
    {error ? <p role="alert">{error}</p> : null}
    <div className="form-actions"><button type="button" className="primary-button" disabled={busy || loading || loadFailed} onClick={() => void save()}>{text("Enregistrer", "Save")}</button></div>
  </ModalDialog>;
}
