import { fromServer, locale, msg, t, tn } from '../i18n/core.js';
import { rich, useLanguage } from '../i18n/react';
import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bot, Check, ClipboardPaste, FileJson, Heart, Minus, RefreshCw, Search, ShieldAlert, Trash2, Upload, Wand2, X } from 'lucide-react';
import { Modal } from './Modal';
import type { ConfirmAction } from './useConfirmation';
import { apiJson, copyText } from './api';
import { cn } from './format';
import { BetaTag, Field, StudioSelect as Select } from './components';
import { Segmented } from './SettingsDialog';
import { workflowState } from './workflowStatus';
import { ModelSetup } from './ModelSetup';
import { peekDownloadReveal } from './useModelDownloads';
import { ComfyRestart, useComfyRestarting } from './ComfyRestart';
import { scrollSideways, useWheelRef } from './wheel';
import type { Mode, Profile, WorkflowImportPreview, WorkflowPreferences, WorkflowRisk, WorkflowSummary } from './types';
import { useThisComputer } from './device';
import type { ShowToast } from './toast';
import { CopyIcon, useCopyFeedback } from "./CopyFeedback";
import { agentPrompt, agentPromptFor, controlLabel, loraNodes, workflowControls } from "./workflowAgentGuide";

type ImportDraft = { raw: unknown; filename: string; preview: WorkflowImportPreview; metadata: WorkflowImportPreview["detected"] };
type Filter = "all" | "favorites" | "attention";

/** The file lines the setup panel already shows as rows (see custom-workflows.js workflowOptionIssues). */
const missingFileIssue = /^Missing (diffusion model|checkpoint|text encoder|VAE|upscale model|file):/;


/** The workflow whose setup panel lists a file, where the download pill leads: the one it was started from, else the first that needs it. */
function workflowNeeding(workflows: WorkflowSummary[], profiles: Profile[] = [], file: string, subject = "") {
  const needs = (workflow: WorkflowSummary) => {
    const missing = profiles.find((profile) => profile.id === workflow.profileId)?.missing || workflow.validation.missingParts || [];
    return missing.some((part) => part.downloads.some((download) => download.file === file));
  };
  return (subject ? workflows.find((workflow) => workflow.id === subject || workflow.profileId === subject) : undefined) || workflows.find(needs);
}

function timeLabel(value = "") {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(locale(), { month: "short", day: "numeric" });
}

function selectedNodeValue(mapping?: { node: string; input: string }) {
  return mapping?.node && mapping?.input ? `${mapping.node}.${mapping.input}` : "__none";
}

/** A node as people know it: its canvas title, else its type, with the id to find it. */
function nodeName(nodes: ImportDraft["metadata"]["nodes"], id: string) {
  const node = nodes.find((item) => item.id === id);
  return node ? `${node.title || node.classType} #${id}` : `#${id}`;
}

/**
 * The honest summary of an import: which studio controls reach the workflow,
 * which don't (and so keep their saved values), and what was only guessed.
 */
function ImportFit({ item }: { item: ImportDraft }) {
  useLanguage();
  const { controls, guessed = [], nodes, kind, loraStack } = item.metadata;
  const relevant = workflowControls.filter((control) => control.editable && !(kind === "image" && (control.key === "frames" || control.key === "fps")) && !(kind === "video" && control.key === "count"));
  const connected = workflowControls.filter((control) => controls[control.key]);
  const unconnected = relevant.filter((control) => !controls[control.key] && !(control.key === "startImage" && item.metadata.mediaInputs?.length));
  const samplers = nodes.filter((node) => /Sampler/i.test(node.classType) && node.inputs.includes("steps"));
  const encoders = nodes.filter((node) => /TextEncode/i.test(node.classType) && (node.inputs.includes("text") || node.inputs.includes("prompt")));
  const loraLoaders = nodes.filter((node) => /lora/i.test(node.classType));
  const rgthree = nodes.find((node) => (Object.values(loraNodes) as string[]).includes(node.classType));
  const samplerNode = controls.seed?.node || controls.steps?.node;

  const notes: React.ReactNode[] = [];
  const guessedPrompt = guessed.filter((key) => key === "prompt" || key === "negative");
  if (guessedPrompt.length) notes.push(guessedPrompt.length === 2
    ? t("Prompt and negative were picked by node order. Check they’re the right way round.")
    : guessedPrompt[0] === "prompt"
      ? t("The prompt was picked by node order. Check it’s the right one.")
      : t("The negative was picked by node order. Check it’s the right one."));
  if (encoders.length > 2) notes.push(tn(encoders.length, "{n} prompt nodes. Only the connected ones get your text; the others keep their saved text.", "{n} prompt nodes. Only the connected ones get your text; the others keep their saved text."));
  if (samplers.length > 1 && samplerNode) notes.push(tn(samplers.length, "{n} samplers. Only {node} follows seed, steps and CFG; the others keep their saved values.", "{n} samplers. Only {node} follows seed, steps and CFG; the others keep their saved values.", { node: nodeName(nodes, samplerNode) }));
  if (loraStack?.node) notes.push(t("LoRA picker connected to {node}.", { node: nodeName(nodes, loraStack.node) }));
  else if (rgthree) notes.push(t("{node} found, but not connected to the LoRA picker. An AI agent can connect it (see below).", { node: rgthree.classType }));
  else if (loraLoaders.length) notes.push(t("The LoRA picker only works with rgthree LoRA loaders. This workflow’s LoRAs stay as saved."));
  else notes.push(t("No LoRA picker. It needs an rgthree Power Lora Loader or Lora Loader Stack in the workflow."));

  return (
    <section className="wf-fit" aria-label={t("Connected controls")}>
      <div className="wf-fit-cols">
        <div>
          <h5>{t("Follows the studio")}</h5>
          {connected.length ? (
            <ul>
              {connected.map((control) => (
                <li key={control.key}>
                  <Check size={12} aria-hidden="true" />
                  <strong>{t(control.label)}</strong>
                  <span>{guessed.includes(control.key) ? t("{node} · guessed", { node: nodeName(nodes, controls[control.key].node) }) : nodeName(nodes, controls[control.key].node)}</span>
                </li>
              ))}
            </ul>
          ) : <p>{t("Nothing connected. It runs as saved, whatever you type.")}</p>}
        </div>
        <div>
          <h5>{t("Stays as saved")}</h5>
          {unconnected.length ? (
            <ul className="is-off">
              {unconnected.map((control) => <li key={control.key}><Minus size={12} aria-hidden="true" /><strong>{t(control.label)}</strong></li>)}
            </ul>
          ) : <p>{t("Every studio control is connected.")}</p>}
        </div>
      </div>
      <ul className="wf-fit-notes">
        {notes.map((note, index) => <li key={index}>{note}</li>)}
        <li>{t("Everything else runs as saved.")}</li>
      </ul>
    </section>
  );
}

/** One node and what it can do. The server says why in English, mid-sentence; its kind picks the whole sentence here. */
function riskLine(risk: WorkflowRisk) {
  const node = risk.title || risk.classType;
  const detail = risk.detail === "its code is in the workflow" ? t("its code is in the workflow") : risk.detail;
  switch (risk.kind) {
    case "code": return detail
      ? rich("<code>{node}</code> runs code on this computer <span>({detail})</span>.", { node, detail })
      : rich("<code>{node}</code> runs code on this computer.", { node });
    case "files": return detail
      ? rich("<code>{node}</code> reads or writes files outside ComfyUI’s own folders <span>({detail})</span>.", { node, detail })
      : rich("<code>{node}</code> reads or writes files outside ComfyUI’s own folders.", { node });
    default: return detail
      ? rich("<code>{node}</code> reaches the internet <span>({detail})</span>.", { node, detail })
      : rich("<code>{node}</code> reaches the internet.", { node });
  }
}

/**
 * Nodes in an imported workflow that do more than make images: they run code,
 * read or write files outside ComfyUI's folders, or go online. Said plainly,
 * node by node, before the workflow is saved.
 */
function ImportRisks({ risks }: { risks: WorkflowRisk[] }) {
  useLanguage();
  return (
    <div className="wf-caution" role="note">
      <strong><ShieldAlert size={14} aria-hidden="true" />{t("This workflow can do more than make images")}</strong>
      <ul>
        {risks.map((risk) => (
          <li key={risk.node}>{riskLine(risk)}</li>
        ))}
      </ul>
      <p>{t("Its nodes run with the same access to this computer as ComfyUI. Import it only if you trust the source.")}</p>
    </div>
  );
}

/** Hands the job of fitting a workflow to an AI agent: a prompt that says what HEISS UI can and can't connect. */
function AgentGuide({ onCopy, copied, forWorkflow }: { onCopy: () => void; copied: boolean; forWorkflow?: boolean }) {
  useLanguage();
  return (
    <div className="wf-agent">
      <span className="wf-agent-icon" aria-hidden="true"><Bot size={16} /></span>
      <div className="wf-agent-text">
        <strong>{forWorkflow ? t("Let an AI agent fix the connections") : t("Prepare a workflow with an AI agent")}</strong>
        <span>{forWorkflow
          ? t("Copies a prompt with this workflow and its connections. Paste it into Claude, ChatGPT or another agent, then import the JSON it returns.")
          : t("Copies a prompt that explains what can be connected. Paste it into Claude, ChatGPT or another agent with your workflow JSON, then import what it returns.")}</span>
      </div>
      <button type="button" className="btn" onClick={onCopy}><CopyIcon copied={copied} size={13} /> {copied ? t("Copied") : forWorkflow ? t("Copy for an agent") : t("Copy prompt")}</button>
    </div>
  );
}

function WorkflowThumbnail({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false);
  return src && !failed
    ? <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />
    : <span className="wf-thumb-empty" aria-hidden="true"><i /><i /><i /><i /><Wand2 size={18} /></span>;
}

function StatusBadge({ validation }: { validation: WorkflowSummary["validation"] }) {
  useLanguage();
  const comfyRestarting = useComfyRestarting();
  const status = workflowState(validation, comfyRestarting);
  return <span className={cn("wf-status", `is-${status.state}`)}><i aria-hidden="true" />{status.label}</span>;
}

export function WorkflowGallery({ view }: { view: any }) {
  useLanguage();
  const comfyRestarting = useComfyRestarting();
  // Importing and deleting workflow files happens at the computer running HEISS UI.
  const thisComputer = useThisComputer();
  const {
    confirmAction, mode, onClose, refreshModels, refreshWorkflows, selectWorkflow, setWorkflowPreferences,
    showToast, workflowPreferences, workflows, setWorkflows, model, chooseModel, models
  } = view as {
    confirmAction: ConfirmAction;
    mode: Mode;
    onClose: () => void;
    refreshModels: (notify?: boolean) => void;
    refreshWorkflows: () => void;
    selectWorkflow: (id: string) => void;
    setWorkflowPreferences: (prefs: WorkflowPreferences) => void;
    showToast: ShowToast;
    workflowPreferences: WorkflowPreferences;
    workflows: WorkflowSummary[];
    setWorkflows: (value: WorkflowSummary[] | ((current: WorkflowSummary[]) => WorkflowSummary[])) => void;
    model: string;
    chooseModel: (id: string) => void;
    models: { profiles: Profile[] } | null;
  };
  // Opened from the download pill: straight to the workflow whose setup panel has that file (ModelSetup lights the row).
  const [revealed] = useState(() => {
    const reveal = peekDownloadReveal("setup");
    return reveal ? workflowNeeding(workflows, models?.profiles, reveal.file, reveal.subject) : undefined;
  });
  const [kind, setKind] = useState<Mode>(revealed?.kind || mode);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(revealed?.id || model || workflows.find((item) => item.kind === mode)?.id || "");
  const [importOpen, setImportOpen] = useState(false);
  const [importStep, setImportStep] = useState<"choose" | "review">("choose");
  const [pasteJson, setPasteJson] = useState("");
  const [imports, setImports] = useState<ImportDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(Boolean(revealed));
  const fileInput = useRef<HTMLInputElement>(null);
  // The filter pills scroll sideways with a plain wheel; their scrollbar is hidden.
  const filtersWheelRef = useWheelRef<HTMLDivElement>(scrollSideways);

  const ofKind = useMemo(() => workflows.filter((item) => item.kind === kind), [kind, workflows]);
  const attentionCount = ofKind.filter((item) => !item.validation.ok).length;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ofKind.filter((item) => {
      if (filter === "favorites" && !item.favorite) return false;
      if (filter === "attention" && item.validation.ok) return false;
      if (!q) return true;
      return [item.name, item.description, item.family, ...(item.tags || [])].join(" ").toLowerCase().includes(q);
    });
  }, [filter, ofKind, query]);
  const selected = filtered.find((item) => item.id === selectedId) || filtered[0] || null;
  const selectedStatus = selected ? workflowState(selected.validation, comfyRestarting) : null;
  // An import's family, from the ones installed here: it shares their LoRA stacks. "Its own" keeps it apart.
  const familyOptions = (current = "") => {
    const known = new Map<string, string>();
    for (const profile of models?.profiles || []) {
      if (profile.family && profile.family !== "custom" && !profile.id.startsWith("custom:")) known.set(profile.family, profile.familyName || profile.family);
    }
    if (current && current !== "custom" && !known.has(current)) known.set(current, current);
    return [{ label: t("Its own"), value: "custom" }, ...[...known].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ label, value }))];
  };
  // The same setup panel as the sidebar, for the model this workflow runs.
  const selectedProfile = selected ? models?.profiles.find((profile) => profile.id === selected.profileId) : undefined;
  // What the setup panel is about: the model's profile, or an imported workflow and the files its loaders name.
  const setupSubject = selectedProfile || (selected ? { id: selected.id, displayName: selected.name, missing: selected.validation.missingParts || [] } : undefined);
  const settingUp = Boolean(setupSubject?.missing?.length);

  const openImport = () => { setImportStep(imports.length ? "review" : "choose"); setImportOpen(true); };
  const closeImport = () => { setImportOpen(false); setImports([]); setImportStep("choose"); setPasteJson(""); };
  const checkAgain = async () => {
    setChecking(true);
    try { refreshModels(false); await Promise.resolve(refreshWorkflows()); } finally { window.setTimeout(() => setChecking(false), 600); }
  };
  const nodesCopy = useCopyFeedback();
  const agentCopy = useCopyFeedback();
  const copyAgent = (text: string, key: string) => agentCopy.copyWith(async () => {
    const ok = await copyText(text);
    if (!ok) showToast(t("Copy failed"), "error");
    return ok;
  }, key);
  const copyMissing = (nodes: string[]) => nodesCopy.copyWith(async () => {
    const ok = await copyText(nodes.join("\n"));
    if (!ok) showToast(t("Copy failed"), "error");
    return ok;
  });

  const updateFavorites = async (id: string) => {
    const favorites = workflowPreferences.favorites.includes(id)
      ? workflowPreferences.favorites.filter((item) => item !== id)
      : [...workflowPreferences.favorites, id];
    const data = await apiJson<{ preferences: WorkflowPreferences }>("/api/workflows/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ favorites })
    });
    setWorkflowPreferences(data.preferences);
    refreshWorkflows();
  };

  const useWorkflow = (workflow: WorkflowSummary) => {
    // A built-in model that only lacks parts can be picked: its setup panel then sits in the sidebar.
    const settingUp = models?.profiles.some((profile) => profile.id === workflow.profileId && profile.missing?.length);
    if (!workflow.validation.ok && !settingUp) {
      showToast(t("This workflow needs setup first"), "error");
      return;
    }
    selectWorkflow(workflow.profileId);
    onClose();
  };

  const deleteWorkflow = async (workflow: WorkflowSummary) => {
    if (!workflow.deleteId) return;
    if (!await confirmAction({ title: t("Delete {name}?", { name: workflow.name }), description: t("To get it back, import its JSON again."), action: t("Delete"), destructive: true })) return;
    setBusy(true);
    try {
      await apiJson(`/api/workflows/${encodeURIComponent(workflow.deleteId)}`, { method: "DELETE" });
      setWorkflows((current) => current.filter((item) => item.id !== workflow.id && item.profileId !== workflow.profileId));
      if (selectedId === workflow.id) {
        const fallback = workflows.find((item) => item.id !== workflow.id && item.kind === mode && item.validation.ok);
        setSelectedId(fallback?.id || "");
      }
      if (model === workflow.profileId) {
        const fallbackProfile = models?.profiles.find((profile) => profile.id !== workflow.profileId && profile.kind === mode);
        if (fallbackProfile) chooseModel(fallbackProfile.id);
      }
      showToast(t("Workflow deleted"), "removed");
      refreshModels(false);
      refreshWorkflows();
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t delete the workflow"), "error");
    } finally {
      setBusy(false);
    }
  };

  const previewRaw = async (raw: unknown, filename = "") => {
    const data = await apiJson<{ preview: WorkflowImportPreview }>("/api/workflows/import/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workflow: raw, filename })
    });
    setImports((current) => [...current, { raw, filename, preview: data.preview, metadata: data.preview.detected }]);
  };

  const readFiles = async (files: FileList | File[]) => {
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const text = await file.text();
        await previewRaw(JSON.parse(text), file.name);
      }
      setImportOpen(true);
      setImportStep("review");
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t read the workflow"), "error");
    } finally {
      setBusy(false);
    }
  };

  const previewPaste = async () => {
    if (!pasteJson.trim()) return;
    setBusy(true);
    try {
      await previewRaw(JSON.parse(pasteJson), "pasted-workflow.json");
      setPasteJson("");
      setImportStep("review");
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t("That isn’t valid workflow JSON"), "error");
    } finally {
      setBusy(false);
    }
  };

  const saveImports = async () => {
    setBusy(true);
    try {
      for (const item of imports) {
        await apiJson("/api/workflows/import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workflow: item.raw, filename: item.filename, metadata: (({ nodes: _nodes, guessed: _guessed, ...metadata }) => metadata)(item.metadata) })
        });
      }
      const count = imports.length;
      setImports([]);
      setImportOpen(false);
      refreshModels(false);
      refreshWorkflows();
      showToast(tn(count, "Workflow imported", "{n} workflows imported"), "success");
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t import the workflow"), "error");
    } finally {
      setBusy(false);
    }
  };

  const updateImport = (index: number, patch: Partial<WorkflowImportPreview["detected"]>) => {
    setImports((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, metadata: { ...item.metadata, ...patch } } : item));
  };

  const updateImportControl = (index: number, key: string, value: string) => {
    const [node, input] = value.split(".");
    setImports((current) => current.map((item, itemIndex) => itemIndex === index ? {
      ...item,
      metadata: (() => {
        const controls = { ...item.metadata.controls };
        if (node && input) controls[key] = { node, input };
        else delete controls[key];
        const guessed = (item.metadata.guessed || []).filter((entry) => entry !== key);
        const mediaInputs = key === "startImage"
          ? node && input
            ? [{ ...(item.metadata.mediaInputs?.[0] || { id: "reference", kind: "image" as const, label: msg("Reference image"), required: false, min: 0, max: 1 }), control: { node, input } }, ...(item.metadata.mediaInputs || []).slice(1)]
            : []
          : item.metadata.mediaInputs;
        return { ...item.metadata, controls, guessed, mediaInputs };
      })()
    } : item));
  };

  return (
    <Modal
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      size="wide"
      busy={busy}
      className="workflow-gallery"
      bodyClassName="wf-layout"
      title={t("Workflows")}
      description={t("Choose what the next generation runs on, or import a ComfyUI workflow.")}
      headerActions={thisComputer ? <button className="btn is-primary" onClick={openImport}><Upload size={15} /><span>{t("Import")}</span></button> : undefined}
      contentProps={{
        onDragEnter: (event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } },
        onDragOver: (event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); },
        onDragLeave: (event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); },
        onDrop: (event) => { event.preventDefault(); setDragging(false); const files = Array.from(event.dataTransfer.files).filter((file) => /json$/i.test(file.type) || /\.json$/i.test(file.name)); if (files.length) readFiles(files); }
      }}
    >
      <section className={cn("wf-browse", mobileDetailsOpen && "is-hidden-mobile")}>
        <div className="wf-toolbar">
          <label className="wf-search">
            <Search size={14} />
            <input className="is-framed" aria-label={t("Search workflows")} value={query} placeholder={t("Search workflows")} onChange={(event) => setQuery(event.target.value)} />
            {query ? <button type="button" aria-label={t("Clear search")} onClick={() => setQuery("")}><X size={13} /></button> : null}
          </label>
          <Segmented label={t("Kind")} value={kind} onChange={(next) => { setKind(next); setFilter("all"); }} options={[{ value: "image", label: t("Image") }, { value: "video", label: <>{t("Video")}<BetaTag /></> }]} />
        </div>
        <div ref={filtersWheelRef} className="wf-filters" role="radiogroup" aria-label={t("Filter workflows")}>
          {([["all", t("All {count}", { count: ofKind.length })], ["favorites", t("Favorites")], ...(attentionCount ? [["attention", t("Needs attention {count}", { count: attentionCount })]] : [])] as Array<[Filter, string]>).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={filter === value} className={cn(filter === value && "active")} onClick={() => setFilter(value)}>{label}</button>
          ))}
        </div>
        {filtered.length ? (
          <div className="wf-grid">
            {filtered.map((workflow) => (
              <button
                key={workflow.id}
                type="button"
                aria-pressed={workflow.id === selected?.id}
                className={cn("wf-card", workflow.id === selected?.id && "active")}
                onClick={() => { setSelectedId(workflow.id); setMobileDetailsOpen(true); }}
                onDoubleClick={() => useWorkflow(workflow)}
              >
                <span className="wf-thumb"><WorkflowThumbnail key={workflow.thumbnail} src={workflow.thumbnail} /></span>
                {workflow.favorite ? <span className="wf-fav" aria-label={t("Favorite")}><Heart size={12} fill="currentColor" /></span> : null}
                {workflow.profileId === model ? <span className="wf-current">{t("In use")}</span> : null}
                <span className="wf-card-copy">
                  <strong>{workflow.name}</strong>
                  <span><em className={cn("wf-origin", workflow.source === "builtin" && "is-builtin")}>{workflow.source === "builtin" ? t("Built in") : t("Imported")}</em>{workflow.familyName || workflow.family}</span>
                </span>
                {workflow.validation.ok && !workflow.validation.unverified ? null : <StatusBadge validation={workflow.validation} />}
              </button>
            ))}
          </div>
        ) : (
          <div className="wf-empty">
            <Search size={20} />
            <h3>{query ? t("Nothing matches") : filter === "favorites" ? t("No favorites yet") : kind === "video" ? t("No video workflows yet") : t("No image workflows yet")}</h3>
            <p>{query ? t("Try another name or clear the search.") : filter === "favorites" ? t("Tap the heart on a workflow to add it here.") : t("Import a ComfyUI workflow.")}</p>
            {query ? <button className="btn" onClick={() => setQuery("")}>{t("Clear search")}</button> : filter === "favorites" ? <button className="btn" onClick={() => setFilter("all")}>{t("Show all")}</button> : thisComputer ? <button className="btn is-primary" onClick={openImport}><Upload size={14} />{t("Import workflow")}</button> : null}
          </div>
        )}
      </section>

      <aside className={cn("wf-detail", mobileDetailsOpen && "is-open-mobile")}>
        {selected && selectedStatus ? (
          <>
            <button type="button" className="btn is-ghost wf-back" onClick={() => setMobileDetailsOpen(false)}><ArrowLeft size={15} />{t("All workflows")}</button>
            <div className="wf-detail-thumb"><WorkflowThumbnail key={selected.thumbnail} src={selected.thumbnail} /></div>
            <div className="wf-detail-head">
              <h3>{selected.name}</h3>
              <button type="button" className={cn("wf-heart", selected.favorite && "active")} aria-pressed={Boolean(selected.favorite)} aria-label={selected.favorite ? t("Remove from favorites") : t("Add to favorites")} disabled={busy} onClick={() => updateFavorites(selected.id).catch((error) => showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t update favorites"), "error"))}>
                <Heart size={16} fill={selected.favorite ? "currentColor" : "none"} />
              </button>
            </div>
            {selected.description ? <p className="wf-detail-desc">{fromServer(selected.description)}</p> : null}

            <div className={cn("wf-health", `is-${selectedStatus.state}`)}>
              <StatusBadge validation={selected.validation} />
              {/* With the setup panel below, its rows say it; the summary and issue lines would repeat them. */}
              {settingUp ? null : <p>{selectedStatus.detail}</p>}
              {setupSubject ? (
                <ModelSetup key={setupSubject.id} variant="gallery" profile={setupSubject} alsoNeedsNodes={Boolean(!selectedProfile && selected.validation.missingNodes?.length)} showToast={showToast} onInstalled={() => { refreshModels(false); refreshWorkflows(); }} />
              ) : null}
              {selected.validation.missingNodes?.length ? (
                <div className="wf-missing">
                  <ul>{selected.validation.missingNodes.map((node) => <li key={node}><code>{node}</code></li>)}</ul>
                  <button className="btn is-ghost" onClick={() => copyMissing(selected.validation.missingNodes || [])}><CopyIcon copied={Boolean(nodesCopy.copied)} size={13} /> {nodesCopy.copied ? t("Copied") : t("Copy names")}</button>
                </div>
              ) : null}
              {[...(selectedProfile?.missing?.length ? [] : selected.validation.issues.filter((issue) => !(selected.validation.missingNodes?.length && issue.startsWith("Missing node class:")) && !(settingUp && missingFileIssue.test(issue)))), ...(selected.validation.warnings || [])].map((issue) => <p className="wf-issue" key={issue}>{fromServer(issue)}</p>)}
              {selected.validation.missingNodes?.length ? <ComfyRestart compact className="wf-restart" onBack={checkAgain} /> : null}
              {selectedStatus.state !== "ready" && !settingUp ? <button className="btn is-ghost" onClick={checkAgain} disabled={checking}><RefreshCw size={13} className={cn(checking && "spin")} />{t("Check again")}</button> : null}
            </div>

            <div className="wf-detail-actions">
              <button className="btn is-primary" onClick={() => useWorkflow(selected)} disabled={busy || (!selected.validation.ok && !selectedProfile?.missing?.length) || selected.profileId === model}>
                {selected.profileId === model ? <><Check size={15} />{t("In use")}</> : t("Use workflow")}
              </button>
              {selected.deleteId && thisComputer ? <button className="btn is-ghost is-danger-text" disabled={busy} onClick={() => deleteWorkflow(selected)}><Trash2 size={14} />{t("Delete")}</button> : null}
            </div>

            <dl className="wf-facts">
              <dt>{t("Source")}</dt><dd>{selected.source === "builtin" ? t("Built in") : t("Imported")}</dd>
              <dt>{t("Family")}</dt><dd>{selected.familyName || selected.family || t("Unknown")}</dd>
              <dt>{t("Last used")}</dt><dd>{timeLabel(selected.lastUsedAt) || t("Never")}</dd>
              {selected.controls?.length ? <><dt>{t("Controls")}</dt><dd>{selected.controls.map((key) => t(controlLabel(key))).join(", ")}</dd></> : null}
              {selected.mediaInputs?.length ? <><dt>{t("Inputs")}</dt><dd>{selected.mediaInputs.map((input) => fromServer(input.label) || t("Reference image")).join(", ")}</dd></> : null}
            </dl>
          </>
        ) : (
          <div className="wf-empty"><Wand2 size={22} /><h3>{t("No workflow selected")}</h3><p>{t("Choose one to see its details.")}</p></div>
        )}
      </aside>

      {dragging ? <div className="wf-drop"><FileJson size={24} /><strong>{t("Drop to import")}</strong><span>{t("ComfyUI workflow JSON, API or visual format")}</span></div> : null}

      <Modal
        open={importOpen}
        onOpenChange={(open) => { if (!open) closeImport(); }}
        size="form"
        busy={busy}
        className="wf-import"
        title={importStep === "choose" ? t("Import workflows") : tn(imports.length, "Review {n} workflow", "Review {n} workflows")}
        description={importStep === "choose"
          ? t("Workflows run as saved, except for the inputs connected to the studio. ComfyUI’s Export (API) JSON works best; the visual format works too.")
          : t("Check what follows the studio. Everything else keeps the workflow’s saved values.")}
        footer={importStep === "choose" ? (
          <>
            <button className="btn" disabled={busy} onClick={closeImport}>{t("Cancel")}</button>
            <button className="btn is-primary" onClick={previewPaste} disabled={busy || !pasteJson.trim()}>{busy ? t("Reading…") : t("Review")}</button>
          </>
        ) : (
          <>
            <button className="btn" disabled={busy} onClick={() => setImportStep("choose")}><ArrowLeft size={14} />{t("Add more")}</button>
            <button className="btn is-primary" onClick={saveImports} disabled={busy || !imports.length}>{busy ? t("Importing…") : tn(imports.length, "Import workflow", "Import {n} workflows")}</button>
          </>
        )}
      >
        {importStep === "choose" ? (
          <>
            <button type="button" className="wf-dropzone" onClick={() => fileInput.current?.click()} disabled={busy}>
              <FileJson size={22} />
              <strong>{t("Choose JSON files")}</strong>
              <span>{t("or drop them anywhere in this window")}</span>
            </button>
            <input ref={fileInput} hidden type="file" accept="application/json,.json" multiple onChange={(event) => { if (event.target.files?.length) readFiles(event.target.files); event.currentTarget.value = ""; }} />
            <Field label={<><ClipboardPaste size={13} />{t("Or paste the JSON")}</>}>
              <textarea className="wf-paste" value={pasteJson} onChange={(event) => setPasteJson(event.target.value)} placeholder="{ … }" spellCheck={false} />
            </Field>
            <AgentGuide onCopy={() => copyAgent(agentPrompt(), "guide")} copied={agentCopy.copied === "guide"} />
          </>
        ) : (
          <div className="wf-review">
            {imports.map((item, index) => {
              const status = workflowState(item.preview.validation, comfyRestarting);
              return (
                <div className="wf-review-card" key={`${item.filename}-${index}`}>
                  <div className="wf-review-head">
                    <span className="wf-review-file"><FileJson size={14} /> {item.filename || t("Pasted workflow")}</span>
                    <span className={cn("wf-status", `is-${status.state}`)}><i aria-hidden="true" />{status.label}</span>
                    <button type="button" className="modal-close" aria-label={t("Remove from import")} onClick={() => setImports((current) => current.filter((_, i) => i !== index))}><X size={14} /></button>
                  </div>
                  {status.state === "missing-nodes" ? <p className="wf-issue">{t("Imports, but won’t run until ComfyUI has these nodes: {nodes}", { nodes: item.preview.validation.missingNodes?.join(", ") })}</p> : null}
                  {item.preview.risks?.length ? <ImportRisks risks={item.preview.risks} /> : null}
                  <Field label={t("Name")}><input className="modal-input" value={item.metadata.name} onChange={(event) => updateImport(index, { name: event.target.value })} /></Field>
                  <div className="wf-review-row">
                    <div className="field"><span>{t("Kind")}</span><Segmented label={t("Kind")} value={item.metadata.kind} onChange={(next) => updateImport(index, { kind: next })} options={[{ value: "image", label: t("Image") }, { value: "video", label: t("Video") }]} /></div>
                    <Field label={t("Family")}><Select value={item.metadata.family || "custom"} onChange={(value) => updateImport(index, { family: value })} options={familyOptions(item.metadata.family)} /></Field>
                  </div>
                  <ImportFit item={item} />
                  <details className="wf-mapping">
                    <summary>{t("Change connections")}</summary>
                    <div className="wf-map-grid">
                      {workflowControls.filter((control) => control.editable).map(({ key, label }) => (
                        <Field key={key} label={t(label)}>
                          <Select
                            value={selectedNodeValue(item.metadata.controls[key])}
                            onChange={(value) => updateImportControl(index, key, value === "__none" ? "" : value)}
                            options={[
                              { label: t("Stays as saved"), value: "__none" },
                              ...item.metadata.nodes.flatMap((node) => node.inputs.map((input) => ({ label: `${node.title || node.classType} #${node.id} · ${input}`, value: `${node.id}.${input}` })))
                            ]}
                          />
                        </Field>
                      ))}
                    </div>
                  </details>
                  <AgentGuide forWorkflow onCopy={() => copyAgent(agentPromptFor(item), `item-${index}`)} copied={agentCopy.copied === `item-${index}`} />
                </div>
              );
            })}
            {!imports.length ? <div className="wf-empty"><FileJson size={20} /><h3>{t("Nothing to import")}</h3><p>{t("Add a file or paste JSON.")}</p></div> : null}
          </div>
        )}
      </Modal>
    </Modal>
  );
}
