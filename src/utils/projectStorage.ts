import { BoxParams, applyGridfinity, clampDivisionThickness, LID_PATTERNS, SLEEVE_AXES, MAX_DRAWERS } from './boxGenerator'
import type { FilamentType } from './filament'
import type { ViewMode } from './boxLayout'

export const DEFAULTS: BoxParams = {
  width: 80,
  depth: 60,
  height: 40,
  dimensionMode: 'exterior' as const,
  interiorTolerance: 0.3,
  wallThickness: 2,
  includeLid: false,
  lidHeight: 5,
  lidTolerance: 0.3,
  divisionsX: [],
  divisionsZ: [],
  divisionThickness: 2,
  lidText: '',
  lidTextDepth: 0.8,
  lidTextSize: 16,
  lidTextStyle: 'engraved' as const,
  lidTextRotation: 0,
  lidPattern: 'none' as const,
  lidPatternSize: 8,
  lidPatternSpacing: 4,
  boxPattern: 'none' as const,
  boxPatternSize: 8,
  boxPatternSpacing: 4,
  boxPatternFloor: true,
  boxPatternDividers: false,
  fingerSlotAxes: 'none' as const,
  fingerSlotWidth: 15,
  fingerSlotDepth: 15,
  fingerSlotPosition: 50,
  fingerSlotDividers: true,
  fingerSlotWalls: true,
  fingerSlotRound: false,
  dividerHeight: 0,
  chamferSize: 0,
  includeHinge: false,
  hingeCount: 1,
  hingeDiameter: 8,
  hingePinDiameter: 3, // snap-axle diameter; Ø3 is sturdy and still snaps easily
  lidStyle: 'lid' as const,
  sleeveTolerance: 0.3,
  sleeveCutout: true,
  sleeveAxis: 'depth' as const,
  sleeveCoverHeight: 0,
  hingeInsertDepth: 0,
  sleeveDrawers: 1,
  stackPockets: false,
  stackMethod: 'pegs' as const,
  stackFootClearance: 0.3,
  stackPocketDiameter: 6.2,
  stackPegStyle: 'press' as const,
  stackPegClearance: 0.1,
  gridfinity: false,
  gridX: 2,
  gridY: 2,
  gridUnits: 6,
  baseplateX: 2,
  baseplateY: 2,
}

export interface SavedProject {
  name: string
  savedAt: string // ISO date
  params: BoxParams
}

const CURRENT_KEY = '3d-box-generator-project'
const CURRENT_NAME_KEY = '3d-box-generator-project-name'
const PROJECTS_KEY = '3d-box-generator-projects'
const SETTINGS_KEY = '3d-box-generator-settings'

const PROJECT_FILE_APP = '3d-box-generator'

// Filesystem-safe version of a project name, used in exported filenames
export function slugify(name: string): string {
  return name.trim().replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '')
}

// ── App settings (not part of any project) ────────────────────────────────────

export interface AppSettings {
  printerBedX: number
  printerBedY: number
  filament: FilamentType // material used for the weight estimates
  viewMode: ViewMode // 3D viewport camera: free perspective or fixed isometric with dimension rulers
  autoArrange: boolean // lay the box and lid out next to each other on the plate in the preview
}

export const DEFAULT_SETTINGS: AppSettings = {
  printerBedX: 220,
  printerBedY: 220,
  filament: 'PLA',
  viewMode: 'perspective',
  autoArrange: true,
}

export function loadSettings(): AppSettings {
  try {
    const saved = localStorage.getItem(SETTINGS_KEY)
    if (saved) return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) }
  } catch {}
  return DEFAULT_SETTINGS
}

export function saveSettings(settings: AppSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {}
}

// Merge unknown/partial data with defaults and enforce cross-field constraints.
// Handles older saves that predate newer params (e.g. divisionThickness).
export function normalizeParams(raw: unknown): BoxParams {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<BoxParams>
  const p: BoxParams = { ...DEFAULTS, ...src }
  // Older projects had dividers at the outer wall thickness
  if (src.divisionThickness == null) p.divisionThickness = p.wallThickness
  p.divisionThickness = clampDivisionThickness(p.divisionThickness, p.wallThickness)
  if (p.lidStyle !== 'sleeve') p.lidStyle = 'lid'
  if (!SLEEVE_AXES.includes(p.sleeveAxis)) p.sleeveAxis = 'depth'
  p.sleeveCoverHeight = Number.isFinite(p.sleeveCoverHeight) ? Math.max(0, p.sleeveCoverHeight) : 0
  p.hingeInsertDepth = Math.min(Math.max(Number(p.hingeInsertDepth) || 0, 0), 20)
  p.sleeveDrawers = Math.min(Math.max(Math.round(Number(p.sleeveDrawers)) || 1, 1), MAX_DRAWERS)
  p.stackPockets = p.stackPockets === true
  p.stackPocketDiameter = Math.min(Math.max(Number(p.stackPocketDiameter) || 6.2, 4), 10)
  if (p.stackPegStyle !== 'builtin') p.stackPegStyle = 'press'
  if (p.stackMethod !== 'foot') p.stackMethod = 'pegs'
  const footGap = Number(p.stackFootClearance)
  p.stackFootClearance = Number.isFinite(footGap) ? Math.min(Math.max(footGap, 0.1), 0.8) : 0.3
  const grip = Number(p.stackPegClearance)
  p.stackPegClearance = Number.isFinite(grip) ? Math.min(Math.max(grip, 0), 0.3) : 0.1
  if (p.dimensionMode !== 'interior') p.dimensionMode = 'exterior'
  p.interiorTolerance = Math.min(Math.max(Number(p.interiorTolerance) || 0, 0), 20)
  if (![0, 90, 180, 270].includes(p.lidTextRotation)) p.lidTextRotation = 0
  if (!LID_PATTERNS.some(o => o.value === p.lidPattern)) p.lidPattern = 'none'
  p.lidPatternSize = Math.min(Math.max(Number(p.lidPatternSize) || 8, 2), 30)
  p.lidPatternSpacing = Math.min(Math.max(Number(p.lidPatternSpacing) || 4, 1.5), 20)
  if (!LID_PATTERNS.some(o => o.value === p.boxPattern)) p.boxPattern = 'none'
  p.boxPatternSize = Math.min(Math.max(Number(p.boxPatternSize) || 8, 2), 30)
  p.boxPatternSpacing = Math.min(Math.max(Number(p.boxPatternSpacing) || 4, 1.5), 20)
  if (!['none', 'x', 'z', 'both'].includes(p.fingerSlotAxes)) p.fingerSlotAxes = 'none'
  p.fingerSlotWidth = Math.min(Math.max(Number(p.fingerSlotWidth) || 15, 2), 100)
  p.fingerSlotDepth = Math.min(Math.max(Number(p.fingerSlotDepth) || 15, 2), 200)
  p.fingerSlotPosition = Math.min(Math.max(Number(p.fingerSlotPosition) || 50, 0), 100)
  p.fingerSlotDividers = p.fingerSlotDividers !== false
  p.fingerSlotWalls = p.fingerSlotWalls !== false
  p.fingerSlotRound = p.fingerSlotRound === true
  p.boxPatternFloor = p.boxPatternFloor !== false
  p.boxPatternDividers = p.boxPatternDividers === true
  p.dividerHeight = Math.max(0, Number(p.dividerHeight) || 0)
  if (!Array.isArray(p.divisionsX)) p.divisionsX = []
  if (!Array.isArray(p.divisionsZ)) p.divisionsZ = []
  p.gridfinity = p.gridfinity === true
  const cells = (v: unknown, fallback: number, max: number) => Math.min(Math.max(Math.round(Number(v)) || fallback, 1), max)
  p.gridX = cells(p.gridX, 2, 10)
  p.gridY = cells(p.gridY, 2, 10)
  p.gridUnits = cells(p.gridUnits, 6, 24)
  p.baseplateX = cells(p.baseplateX, 2, 8)
  p.baseplateY = cells(p.baseplateY, 2, 8)
  return applyGridfinity(p)
}

// ── Current working state (autosaved) ────────────────────────────────────────

export function loadCurrentParams(): BoxParams {
  try {
    const saved = localStorage.getItem(CURRENT_KEY)
    if (saved) return normalizeParams(JSON.parse(saved))
  } catch {}
  return DEFAULTS
}

export function saveCurrentParams(params: BoxParams) {
  try {
    localStorage.setItem(CURRENT_KEY, JSON.stringify(params))
  } catch {}
}

export function clearCurrentParams() {
  localStorage.removeItem(CURRENT_KEY)
  localStorage.removeItem(CURRENT_NAME_KEY)
}

export function loadCurrentProjectName(): string {
  try {
    return localStorage.getItem(CURRENT_NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveCurrentProjectName(name: string) {
  try {
    localStorage.setItem(CURRENT_NAME_KEY, name)
  } catch {}
}

// ── Named projects ────────────────────────────────────────────────────────────

export function loadProjects(): SavedProject[] {
  try {
    const saved = localStorage.getItem(PROJECTS_KEY)
    if (saved) {
      const list = JSON.parse(saved)
      if (Array.isArray(list)) {
        return list
          .filter((p): p is SavedProject => p && typeof p.name === 'string' && p.params)
          .map(p => ({ ...p, params: normalizeParams(p.params) }))
      }
    }
  } catch {}
  return []
}

export function persistProjects(projects: SavedProject[]) {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects))
  } catch {}
}

// Insert or overwrite (case-insensitive name match), keeping the list sorted
export function upsertProject(projects: SavedProject[], name: string, params: BoxParams): SavedProject[] {
  const next = projects.filter(p => p.name.toLowerCase() !== name.toLowerCase())
  next.push({ name, savedAt: new Date().toISOString(), params })
  next.sort((a, b) => a.name.localeCompare(b.name))
  return next
}

// ── Shareable JSON files ──────────────────────────────────────────────────────

function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function exportProjectFile(name: string, params: BoxParams) {
  const data = {
    app: PROJECT_FILE_APP,
    version: 1,
    name,
    exportedAt: new Date().toISOString(),
    params,
  }
  downloadJson(data, `${slugify(name) || 'box-project'}.json`)
}

// Accepts files exported by exportProjectFile, or a bare params object
export function parseProjectFile(text: string): { name: string; params: BoxParams } {
  const data = JSON.parse(text)
  if (!data || typeof data !== 'object') throw new Error('Not a project file')
  const raw = data.params && typeof data.params === 'object' ? data.params : data
  if (typeof raw.width !== 'number' || typeof raw.depth !== 'number' || typeof raw.height !== 'number') {
    throw new Error('Missing box dimensions')
  }
  const name = typeof data.name === 'string' ? data.name : ''
  return { name, params: normalizeParams(raw) }
}

// Whole saved-project library as one backup file — move all projects to
// another laptop in a single export/import (or keep the file in a synced
// folder like iCloud Drive as an offline backup).
export function exportAllProjectsFile(projects: SavedProject[]) {
  const data = {
    app: PROJECT_FILE_APP,
    version: 1,
    kind: 'project-library',
    exportedAt: new Date().toISOString(),
    projects,
  }
  downloadJson(data, `box-projects-${new Date().toISOString().slice(0, 10)}.json`)
}

export type ProjectImport =
  | { kind: 'single'; name: string; params: BoxParams }
  | { kind: 'library'; projects: SavedProject[] }

// Accepts single-project files (exportProjectFile), library backups
// (exportAllProjectsFile), or a bare params object
export function parseProjectImport(text: string): ProjectImport {
  const data = JSON.parse(text)
  if (data && typeof data === 'object' && Array.isArray(data.projects)) {
    const projects = (data.projects as unknown[])
      .filter((p): p is SavedProject => !!p && typeof (p as any).name === 'string' && !!(p as any).params)
      .map(p => ({
        name: p.name,
        savedAt: typeof p.savedAt === 'string' ? p.savedAt : new Date().toISOString(),
        params: normalizeParams(p.params),
      }))
    if (projects.length === 0) throw new Error('Library file contains no projects')
    return { kind: 'library', projects }
  }
  const { name, params } = parseProjectFile(text)
  return { kind: 'single', name, params }
}

// ── Share links ───────────────────────────────────────────────────────────────
// The project is base64url-encoded into the URL *fragment* (#p=…). Fragments
// never leave the browser — they are not sent to any server, including the
// GitHub Pages host — so this is as private as a file, but it's just a link
// you can AirDrop/message to yourself or someone else.

export function buildShareLink(name: string, params: BoxParams): string {
  const payload = JSON.stringify({ v: 1, name, params })
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(payload)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${location.origin}${location.pathname}#p=${b64}`
}

// Reads and consumes a share link's fragment on app load; null when absent
// or malformed. Consuming (clearing the hash) keeps a stale link from
// re-importing on every reload.
export function consumeShareLink(): { name: string; params: BoxParams } | null {
  const match = /^#p=([A-Za-z0-9_-]+)$/.exec(location.hash)
  if (!match) return null
  history.replaceState(null, '', location.pathname + location.search)
  try {
    const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    const data = JSON.parse(new TextDecoder().decode(bytes))
    if (!data?.params || typeof data.params.width !== 'number') return null
    return {
      name: typeof data.name === 'string' ? data.name : '',
      params: normalizeParams(data.params),
    }
  } catch {
    return null
  }
}
