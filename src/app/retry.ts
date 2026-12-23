import { normalizeLoras } from './loras';
import { msg } from '../i18n/core.js';
import type { GalleryItem } from './types';

export type RetryOptions = { smaller?: boolean; tiledDecode?: boolean };

/** What a retry sends to /api/generate: the failed run's own settings, not the composer's. The label is shown with t(). */
export type RetryRequest = { kind: 'image' | 'video'; body: Record<string, unknown>; label: string };

/** A side three quarters as long (about half the pixels), on the 16 px grid every family accepts. */
export function smallerSide(value: number) {
  return Math.max(256, Math.round((value * 0.75) / 16) * 16);
}

/**
 * The request that runs a failed item again, exactly as it was asked for, with
 * the seed it drew so the retry is the same picture. `smaller` shrinks both
 * sides; `tiledDecode` decodes in tiles (built-in models only).
 */
export function retryRequest(item: GalleryItem, options: RetryOptions = {}): RetryRequest {
  const settings = item.settings || {};
  const kind = item.type === 'video' ? 'video' : 'image';
  const width = Number(settings.width || item.width || 0);
  const height = Number(settings.height || item.height || 0);
  const references = Array.isArray(settings.referenceAssets) ? settings.referenceAssets as Array<{ slot?: string; assetId?: string }> : [];
  const seed = String(settings.seed ?? '');
  const body: Record<string, unknown> = {
    kind,
    prompt: item.prompt || '',
    negative: item.negative || '',
    profileId: String(settings.profileId || item.model || ''),
    model: item.model || '',
    workflow: String(settings.workflow || ''),
    ...(settings.modelName ? { modelName: String(settings.modelName) } : {}),
    textEncoder: String(settings.textEncoder || ''),
    ...(Array.isArray(settings.textEncoders) ? { textEncoders: settings.textEncoders.map(String) } : {}),
    vae: String(settings.vae || ''),
    clipType: String(settings.clipType || ''),
    weightDtype: String(settings.weightDtype || 'default'),
    width: options.smaller && width ? smallerSide(width) : width,
    height: options.smaller && height ? smallerSide(height) : height,
    steps: Number(settings.steps || 0) || undefined,
    cfg: Number(settings.cfg || 0) || undefined,
    ...(settings.denoise ? { denoise: Number(settings.denoise) } : {}),
    sampler: String(settings.sampler || ''),
    scheduler: String(settings.scheduler || ''),
    seed: /^\d+$/.test(seed) ? seed : '',
    count: Number(settings.count || 1),
    ...(kind === 'video' ? { frames: Number(settings.frames || 0) || undefined, fps: Number(settings.fps || 0) || undefined } : {}),
    loras: normalizeLoras(settings.loras),
    autoResizeInputs: settings.autoResizeInputs !== false,
    // Try again repeats the run as it was made, with or without the prompt enhancer.
    promptUpsampler: settings.promptUpsampler !== false,
    referenceAssets: references.filter((ref) => ref?.assetId).map((ref) => ({ slot: ref.slot || 'reference', assetId: ref.assetId })),
    // Edit unless the run's first reference only guided: then the retry keeps its size and aspect too.
    referenceRole: settings.referenceRole === 'reference' ? 'reference' : 'edit',
    startImageId: item.startImageId || item.referenceImage || '',
    startImageName: item.referenceImageName || String(settings.referenceImageName || ''),
    privateVault: Boolean(item.privateVault),
    ...(options.tiledDecode ? { tiledDecode: true } : {})
  };
  const label = options.smaller ? msg('Trying again smaller') : options.tiledDecode ? msg('Trying again, decoding in tiles') : msg('Trying again');
  return { kind, body, label };
}
