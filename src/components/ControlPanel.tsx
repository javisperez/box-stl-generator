import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, Wand2 } from 'lucide-react'
import { Button } from './ui/button'
import { Group } from './ui/group'
import { Segmented } from './ui/segmented'
import { SliderField } from './ui/slider-field'
import { SwitchRow } from './ui/switch'
import { StartFromDialog } from './StartFromDialog'
import { DividerEditor } from './DividerEditor'
import { BoxParams, dividerHeightMm, hasHinge, bodyHeight, GF_BASE_H, GF_PITCH, GF_UNIT, hingeInsertMax, sleeveCoverMax, sleeveOuterDims, LID_PATTERNS, drawerCount, MAX_DRAWERS, stackPockets, stackingApplies, stackFoot, stackFootHeight, STACK_SKIN, STACK_MAGNET_DEPTH } from '@/utils/boxGenerator'
import { AppSettings } from '@/utils/projectStorage'
import { AXIS_COLORS as AXIS, Closure, closureOf, frictionLipDepth } from '@/utils/boxLayout'
import { FILAMENTS, formatGrams } from '@/utils/filament'
import { track } from '@/utils/analytics'

interface ControlPanelProps {
  params: BoxParams
  onParamsChange: (params: BoxParams) => void
  previewInPlace: boolean
  onPreviewInPlaceChange: (value: boolean) => void
  settings: AppSettings
  onSettingsChange: (settings: AppSettings) => void
  boxVolume: number
  lidVolume: number
  onExportBox: () => void
  onExportLid: () => void
  pegVolume: number // 0 unless there are press-in stacking pegs to print
  onExportPegs: () => void
  onExportBaseplate: () => void
  // The box and lid/sleeve fit on the plate at the same time (each may fit alone but not together)
  partsFitTogether: boolean
}

type TabType = 'box' | 'lid' | 'print'

const PRINTER_PRESETS: { label: string; bedX: number; bedY: number }[] = [
  { label: 'Custom', bedX: 0, bedY: 0 },
  { label: 'Bambu Lab X1 / P1S', bedX: 256, bedY: 256 },
  { label: 'Bambu Lab A1', bedX: 256, bedY: 256 },
  { label: 'Bambu Lab A1 Mini', bedX: 180, bedY: 180 },
  { label: 'Prusa MK4 / MK3S+', bedX: 250, bedY: 210 },
  { label: 'Prusa Mini+', bedX: 180, bedY: 180 },
  { label: 'Creality Ender 3', bedX: 220, bedY: 220 },
  { label: 'Creality K1 / K1 Max', bedX: 300, bedY: 300 },
  { label: 'Voron 2.4 (350)', bedX: 350, bedY: 350 },
  { label: 'Voron 0.2', bedX: 120, bedY: 120 },
  { label: 'Elegoo Neptune 4', bedX: 225, bedY: 225 },
]

const fieldCls = 'w-full px-3 py-2 text-sm rounded-md border bg-background focus:outline-none focus:border-ring'
const labelCls = 'text-xs text-muted-foreground'

export function ControlPanel({
  params, onParamsChange, previewInPlace, onPreviewInPlaceChange,
  settings, onSettingsChange, boxVolume, lidVolume, onExportBox, onExportLid, onExportBaseplate, partsFitTogether, pegVolume, onExportPegs,
}: ControlPanelProps) {
  const [activeTab, setActiveTab] = useState<TabType>('box')
  const [startFromOpen, setStartFromOpen] = useState(false)

  const updateParam = (key: keyof BoxParams, value: number | boolean | string) => {
    const next = { ...params, [key]: value }
    // Divider walls can never be thicker than the outer walls
    if (key === 'wallThickness') {
      next.divisionThickness = Math.min(next.divisionThickness, value as number)
    }
    onParamsChange(key.startsWith('stack') ? keepInterior(next) : next)
  }

  // ── Interior-dimension entry mode ───────────────────────────────────────────
  // width/depth/height always store the box's OUTER size (the generator never
  // sees dimensionMode/interiorTolerance). In 'interior' mode the Box tab's
  // sliders instead show/edit the target interior cavity size — the outer size
  // is derived so that cavity = entered value + tolerance. Sides lose two
  // walls; height only loses the floor (the top is open).
  const isInteriorMode = params.dimensionMode === 'interior'
  const footUnder = (p: BoxParams) => stackFoot(p) ? stackFootHeight(p) : 0
  const wallTerm = (axis: 'width' | 'depth' | 'height') => axis === 'height' ? params.wallThickness + footUnder(params) : 2 * params.wallThickness
  // Keep stored dims at a sane precision — repeated +/- deltas across mode
  // switches otherwise accumulate binary floating-point noise (e.g. 91.59999999999985)
  const round2 = (n: number) => Math.round(n * 100) / 100

  const dimensionDisplayValue = (axis: 'width' | 'depth' | 'height') =>
    isInteriorMode
      ? Math.max(0, round2(params[axis] - wallTerm(axis) - params.interiorTolerance))
      : params[axis]

  const setDimension = (axis: 'width' | 'depth' | 'height', displayValue: number) => {
    updateParam(axis, isInteriorMode ? round2(displayValue + wallTerm(axis) + params.interiorTolerance) : displayValue)
  }

  // A stacking foot takes height under the floor: when one appears, changes or
  // goes away in interior mode, move the outer height so the cavity stays put
  const keepInterior = (next: BoxParams): BoxParams => {
    const delta = footUnder(next) - footUnder(params)
    return isInteriorMode && delta ? { ...next, height: round2(next.height + delta) } : next
  }

  // Wall thickness eats into the interior — in interior mode, grow the outer
  // size along with it so the content-size target the user set stays fit.
  const setWallThickness = (value: number) => {
    const deltaWt = value - params.wallThickness
    const next = { ...params, wallThickness: value }
    next.divisionThickness = Math.min(next.divisionThickness, value)
    if (isInteriorMode) {
      next.width = round2(params.width + 2 * deltaWt)
      next.depth = round2(params.depth + 2 * deltaWt)
      next.height = round2(params.height + deltaWt)
      // A stacking foot grows with the wall too
      if (footUnder(params)) next.height = round2(next.height + stackFootHeight(next) - stackFootHeight(params))
    }
    onParamsChange(next)
  }

  // Changing the fit tolerance shifts the outer size by the same delta on
  // every axis, keeping the interior target (the value shown in the field)
  // unchanged while the cavity itself tightens or loosens.
  const setInteriorTolerance = (value: number) => {
    const deltaTol = value - params.interiorTolerance
    onParamsChange({
      ...params,
      interiorTolerance: value,
      width: round2(params.width + deltaTol),
      depth: round2(params.depth + deltaTol),
      height: round2(params.height + deltaTol),
    })
  }

  // Entering interior mode loosens the box by the tolerance (so the cavity
  // reads back exactly what you'd type in); leaving it strips that same gap
  // back out, so a plain "Exterior" box never carries a leftover fit-tolerance
  // gap it can't account for. The two are exact inverses, so toggling back
  // and forth without touching anything else is lossless.
  const setDimensionMode = (mode: 'exterior' | 'interior') => {
    if (mode === params.dimensionMode) return
    const sign = mode === 'interior' ? 1 : -1
    const tol = params.interiorTolerance
    onParamsChange({
      ...params,
      dimensionMode: mode,
      width: Math.max(1, round2(params.width + sign * tol)),
      depth: Math.max(1, round2(params.depth + sign * tol)),
      height: Math.max(1, round2(params.height + sign * tol)),
    })
  }

  // ── Closure: none / lid / sleeve / hinged lid are one choice over three params ──
  const closure = closureOf(params)

  const setClosure = (c: Closure) => {
    if (c === closure) return
    if (c === 'none') onParamsChange(keepInterior({ ...params, includeLid: false }))
    else if (c === 'sleeve') onParamsChange(keepInterior({ ...params, includeLid: true, lidStyle: 'sleeve', includeHinge: false }))
    else onParamsChange(keepInterior({ ...params, includeLid: true, lidStyle: 'lid', includeHinge: c === 'hinged' }))
  }

  const isSleeveStyle = closure === 'sleeve'
  // Hinged lids are flat unless they have an insert rim; tolerance only matters for that rim
  const showTolerance = closure === 'sleeve' || closure === 'lid' || (closure === 'hinged' && params.hingeInsertDepth > 0)
  const toleranceValue = isSleeveStyle ? params.sleeveTolerance : params.lidTolerance
  const lipDepth = frictionLipDepth(params)
  const insertMax = hingeInsertMax(params)
  const drawers = drawerCount(params)
  const pockets = stackPockets(params)
  const nesting = params.stackPockets && params.stackMethod === 'foot' && !params.includeHinge
  const foot = stackFoot(params)
  // Hinged lids only stack with pegs
  const stackMethod = params.includeHinge ? 'pegs' : params.stackMethod
  // Thinnest wall that takes a full-depth magnet pocket
  const magnetWall = STACK_MAGNET_DEPTH + STACK_SKIN

  // ── Plate fit ───────────────────────────────────────────────────────────────
  const bedX = settings.printerBedX
  const bedY = settings.printerBedY
  const fitsPlate = (w: number, d: number) =>
    (w <= bedX && d <= bedY) || (w <= bedY && d <= bedX)

  const sleeve = sleeveOuterDims(params)
  const footprints: { name: string; w: number; d: number }[] = [
    { name: 'Box', w: params.width, d: params.depth },
  ]
  if (params.includeLid) {
    footprints.push(isSleeveStyle
      ? { name: 'Sleeve', w: +sleeve.w.toFixed(1), d: +sleeve.d.toFixed(1) }
      : { name: 'Lid', w: params.width, d: params.depth })
  }
  const oversized = footprints.filter(f => !fitsPlate(f.w, f.d))

  // ── Interior dimensions & compartment maths (readouts) ─────────────────────
  // Box dims are OUTER; interior loses two walls in X/Z and only the floor in Y
  const innerW = Math.max(0, params.width - 2 * params.wallThickness)
  const innerD = Math.max(0, params.depth - 2 * params.wallThickness)
  const innerH = Math.max(0, bodyHeight(params) - params.wallThickness - lipDepth)
  const fmt = (n: number) => String(Math.round(n * 10) / 10)
  const compartments = (params.divisionsX.length + 1) * (params.divisionsZ.length + 1)
  const hasDividers = params.divisionsX.length + params.divisionsZ.length > 0
  const fullDividerHeight = Math.max(0.5, bodyHeight(params) - params.wallThickness)

  const patternLabel = (value: string) => LID_PATTERNS.find(p => p.value === value)?.label ?? value
  // Dividers the finger slots can reach: X slots notch dividers along the width, Z slots along the depth
  const hasSlotDividers =
    ((params.fingerSlotAxes === 'x' || params.fingerSlotAxes === 'both') && params.divisionsX.length > 0) ||
    ((params.fingerSlotAxes === 'z' || params.fingerSlotAxes === 'both') && params.divisionsZ.length > 0)
  const fingerLabel = { none: 'None', x: 'X walls', z: 'Z walls', both: 'Both' }[params.fingerSlotAxes]

  const renderPatternControls = (
    pattern: BoxParams['boxPattern'], size: number, spacing: number,
    keys: { pattern: keyof BoxParams; size: keyof BoxParams; spacing: keyof BoxParams },
  ) => (
    <>
      <select
        aria-label="Cutout pattern"
        value={pattern}
        onChange={(e) => updateParam(keys.pattern, e.target.value)}
        className={fieldCls}
      >
        {LID_PATTERNS.map(({ value, label }) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
      {pattern !== 'none' && (
        <>
          <SliderField label="Cutout size" unit="mm" min={3} max={25} step={0.5} value={size}
            onChange={(v) => updateParam(keys.size, v)} />
          <SliderField label="Cutout spacing" unit="mm" min={2} max={15} step={0.5} value={spacing}
            onChange={(v) => updateParam(keys.spacing, v)}
            hint="Wider spacing means a stronger part; larger cutouts save more filament." />
        </>
      )}
    </>
  )

  const tabs: [TabType, string][] = [['box', 'Box'], ['lid', 'Lid'], ['print', 'Print']]

  return (
    <div className="px-4 pb-4">
      {/* Tabs — sticky within the sidebar's scroll container */}
      <div className="sticky top-0 z-10 bg-card -mx-4 px-4 mb-4 border-b flex gap-5" role="tablist">
        {tabs.map(([tab, label]) => (
          <button
            key={tab}
            role="tab"
            aria-selected={activeTab === tab}
            className={`py-3 text-sm border-b-2 -mb-px transition-colors ${
              activeTab === tab
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
            onClick={() => { setActiveTab(tab); track('tab_viewed', { tab }) }}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'box' && (
        <div className="space-y-4">
          {!params.gridfinity && (
            <Button variant="secondary" className="w-full justify-start text-muted-foreground" onClick={() => setStartFromOpen(true)}>
              <Wand2 className="mr-2 h-4 w-4" />
              Start from volume, items or divisions…
            </Button>
          )}

          <div className="space-y-0">
            <div className="space-y-2 pb-3">
              <span className={labelCls}>Box type</span>
              <Segmented
                aria-label="Box type"
                value={params.gridfinity ? 'gridfinity' : 'standard'}
                onChange={(v) => onParamsChange({ ...params, gridfinity: v === 'gridfinity' })}
                options={[
                  { value: 'standard', label: 'Custom size' },
                  { value: 'gridfinity', label: 'Gridfinity' },
                ]}
              />
              <p className="text-xs text-muted-foreground">
                {params.gridfinity
                  ? `A bin that fits Gridfinity baseplates: its size is set in grid cells on a ${GF_PITCH} mm pitch, with a standard foot. Print a baseplate from the Print tab.`
                  : 'Any size you like, set in millimetres.'}
              </p>
            </div>

            {params.gridfinity && (
              <Group
                title="Grid size"
                defaultOpen
                summary={`${params.gridX}×${params.gridY} · ${params.gridUnits}u`}
              >
                <SliderField label="Cells wide" min={1} max={10} step={1} color={AXIS.width} value={params.gridX}
                  onChange={(v) => updateParam('gridX', v)} />
                <SliderField label="Cells deep" min={1} max={10} step={1} color={AXIS.depth} value={params.gridY}
                  onChange={(v) => updateParam('gridY', v)} />
                <SliderField label="Height units" min={2} max={24} step={1} color={AXIS.height} value={params.gridUnits}
                  onChange={(v) => updateParam('gridUnits', v)}
                  hint={`Each unit is ${GF_UNIT} mm, counted from the bottom of the foot. No stacking lip is added.`} />
                <div className="rounded-md border bg-background/40 px-3 py-2 text-xs text-muted-foreground">
                  Outer size{' '}
                  <span className="font-mono text-foreground">{fmt(params.width)} × {fmt(params.depth)} × {fmt(params.height)}</span> mm
                  {' '}· usable interior{' '}
                  <span className="font-mono text-foreground">{fmt(innerW)} × {fmt(innerD)} × {fmt(innerH)}</span> mm
                </div>
              </Group>
            )}

            {!params.gridfinity && (
            <Group title="Size" defaultOpen summary={`${fmt(params.width)}×${fmt(params.depth)}×${fmt(params.height)} mm`}>
              <Segmented
                aria-label="Dimensions are"
                value={params.dimensionMode}
                onChange={setDimensionMode}
                options={[
                  { value: 'exterior', label: 'Outer size' },
                  { value: 'interior', label: 'Inner cavity' },
                ]}
              />
              {isInteriorMode && (
                <SliderField
                  label="Tolerance"
                  unit="mm"
                  min={0}
                  max={10}
                  step={0.1}
                  value={params.interiorTolerance}
                  onChange={setInteriorTolerance}
                  hint="Extra clearance added to the cavity on top of the size you enter. Raise it for loose contents, lower it (even to 0) for a snug fit."
                />
              )}
              <SliderField
                label={isInteriorMode ? 'Width, inside' : 'Width'}
                unit="mm"
                color={AXIS.width}
                min={isInteriorMode ? 1 : 10}
                max={isInteriorMode
                  ? Math.max(1, (bedX > 0 ? bedX : 200) - wallTerm('width') - params.interiorTolerance)
                  : (bedX > 0 ? bedX : 200)}
                step={0.5}
                value={dimensionDisplayValue('width')}
                onChange={(value) => setDimension('width', value)}
              />
              <SliderField
                label={isInteriorMode ? 'Depth, inside' : 'Depth'}
                unit="mm"
                color={AXIS.depth}
                min={isInteriorMode ? 1 : 10}
                max={isInteriorMode
                  ? Math.max(1, (bedY > 0 ? bedY : 200) - wallTerm('depth') - params.interiorTolerance)
                  : (bedY > 0 ? bedY : 200)}
                step={0.5}
                value={dimensionDisplayValue('depth')}
                onChange={(value) => setDimension('depth', value)}
              />
              <SliderField
                label={isInteriorMode ? 'Height, inside' : 'Height'}
                unit="mm"
                color={AXIS.height}
                min={isInteriorMode ? 1 : 10}
                max={isInteriorMode ? Math.max(1, 200 - wallTerm('height') - params.interiorTolerance) : 200}
                step={0.5}
                value={dimensionDisplayValue('height')}
                onChange={(value) => setDimension('height', value)}
              />
              <div
                className="rounded-md border bg-background/40 px-3 py-2 text-xs text-muted-foreground"
                title={`Sides lose two ${params.wallThickness} mm walls; the height loses the floor${lipDepth > 0 ? ` and the ${params.lidHeight} mm lid lip` : ''}.`}
              >
                {isInteriorMode ? 'Outer size' : 'Usable interior'}{' '}
                <span className="font-mono text-foreground">
                  {isInteriorMode
                    ? `${fmt(params.width)} × ${fmt(params.depth)} × ${fmt(params.height)}`
                    : `${fmt(innerW)} × ${fmt(innerD)} × ${fmt(innerH)}`}
                </span>{' '}
                mm
                {isInteriorMode && (
                  <> · interior <span className="font-mono text-foreground">{fmt(innerW)} × {fmt(innerD)} × {fmt(innerH)}</span></>
                )}
                {lipDepth > 0 && <> · {params.lidHeight} mm lid lip included</>}
              </div>
            </Group>
            )}

            <Group
              title="Dividers"
              defaultOpen
              summary={`${compartments} compartment${compartments === 1 ? '' : 's'}`}
            >
              <DividerEditor params={params} onChange={(patch) => onParamsChange({ ...params, ...patch })} />
              <SliderField
                label="Divider"
                unit="mm"
                min={0.4}
                max={params.wallThickness}
                step={0.2}
                value={params.divisionThickness}
                onChange={(value) => updateParam('divisionThickness', value)}
                hint={`Thickness of the internal dividers. Capped at the wall thickness (${params.wallThickness} mm).`}
              />
              {hasDividers && (
                <SliderField
                  label="Divider height"
                  unit="mm"
                  min={Math.min(1, fullDividerHeight)}
                  max={fullDividerHeight}
                  step={0.5}
                  value={dividerHeightMm(params)}
                  onChange={(value) => updateParam('dividerHeight', value >= fullDividerHeight - 0.01 ? 0 : value)}
                  suffix={params.dividerHeight <= 0 ? <span>full</span> : undefined}
                  hint="Measured from the floor. Full height is flush with the box top; lower dividers sit below the rim, so contents can overhang them and a lid's lip clears them."
                />
              )}
            </Group>

            <Group title="Walls" summary={`${fmt(params.wallThickness)} mm`}>
              <SliderField
                label="Wall"
                unit="mm"
                min={1}
                max={10}
                step={0.5}
                value={params.wallThickness}
                onChange={setWallThickness}
                hint={isInteriorMode
                  ? 'Thickness of the outer walls and the floor. In inner-cavity mode the outer size grows with it, so the cavity stays put.'
                  : 'Thickness of the outer walls and the floor. Thicker walls shrink the interior; the outer size stays the same.'}
              />
              <SliderField
                label="Chamfer"
                unit="mm"
                min={0}
                max={Math.min(params.wallThickness, params.width / 4, params.depth / 4)}
                step={0.5}
                value={params.chamferSize}
                onChange={(value) => updateParam('chamferSize', value)}
                hint="45° bevel on the four outer vertical edges. Cosmetic only; 0 keeps square corners."
              />
            </Group>

            <Group
              title="Details"
              summary={[
                params.fingerSlotAxes !== 'none' ? `Finger slots: ${fingerLabel}` : null,
                params.boxPattern !== 'none' ? patternLabel(params.boxPattern) : null,
              ].filter(Boolean).join(' · ') || 'No slots · no cutouts'}
            >
              <div className="space-y-2">
                <span className={labelCls} title="Notches cut down from the top edge so you can pinch cards or flat items out of each compartment.">
                  Finger slots
                </span>
                <Segmented
                  aria-label="Finger slots"
                  value={params.fingerSlotAxes}
                  onChange={(value) => updateParam('fingerSlotAxes', value)}
                  options={[
                    { value: 'none', label: 'None' },
                    { value: 'x', label: 'X walls' },
                    { value: 'z', label: 'Z walls' },
                    { value: 'both', label: 'Both' },
                  ]}
                />
                {hasHinge(params) && params.fingerSlotAxes !== 'none' && params.fingerSlotWalls && (
                  <p className="text-xs text-muted-foreground">With a hinge, the back wall stays solid.</p>
                )}
              </div>
              {params.fingerSlotAxes !== 'none' && (
                <>
                  <SwitchRow
                    label="Notch outer walls"
                    checked={params.fingerSlotWalls}
                    onChange={(v) => updateParam('fingerSlotWalls', v)}
                  />
                  {hasSlotDividers && (
                    <SwitchRow
                      label="Notch divider walls"
                      checked={params.fingerSlotDividers}
                      onChange={(v) => updateParam('fingerSlotDividers', v)}
                    />
                  )}
                  {!params.fingerSlotWalls && !(hasSlotDividers && params.fingerSlotDividers) && (
                    <p className="text-xs text-amber-400">
                      Nothing to notch yet.{' '}
                      {hasSlotDividers ? 'Turn on the outer walls or the divider walls.' : 'Turn on the outer walls, or add dividers on these axes.'}
                    </p>
                  )}
                  <SwitchRow
                    label="Rounded bottom"
                    checked={params.fingerSlotRound}
                    onChange={(v) => updateParam('fingerSlotRound', v)}
                  />
                  <SliderField label="Slot width" unit="mm" min={5} max={60} value={params.fingerSlotWidth}
                    onChange={(value) => updateParam('fingerSlotWidth', value)} />
                  <SliderField label="Slot depth" unit="mm" min={2}
                    max={Math.max(2, bodyHeight(params) - params.wallThickness - 0.5)} step={0.5}
                    value={params.fingerSlotDepth}
                    onChange={(value) => updateParam('fingerSlotDepth', value)}
                    hint="How far down from the top edge the notch reaches. It always stops just above the floor." />
                  <SliderField label="Slot position" unit="%" min={0} max={100} value={params.fingerSlotPosition}
                    onChange={(value) => updateParam('fingerSlotPosition', value)}
                    hint="Where each notch sits along its open span; 50% is centred." />
                </>
              )}

              <div className="space-y-2 pt-1">
                <span className={labelCls} title="Holes cut through the side walls and floor to save filament.">Cutout pattern</span>
                {renderPatternControls(params.boxPattern, params.boxPatternSize, params.boxPatternSpacing,
                  { pattern: 'boxPattern', size: 'boxPatternSize', spacing: 'boxPatternSpacing' })}
                {params.boxPattern !== 'none' && (
                  <SwitchRow
                    label="Cutouts in the floor"
                    checked={params.boxPatternFloor}
                    onChange={(v) => updateParam('boxPatternFloor', v)}
                  />
                )}
                {params.boxPattern !== 'none' && hasDividers && (
                  <SwitchRow
                    label="Cutouts in the dividers"
                    checked={params.boxPatternDividers}
                    onChange={(v) => updateParam('boxPatternDividers', v)}
                  />
                )}
                {hasHinge(params) && params.boxPattern !== 'none' && (
                  <p className="text-xs text-muted-foreground">The back wall stays solid to support the hinge.</p>
                )}
              </div>
            </Group>
          </div>
        </div>
      )}

      {activeTab === 'lid' && (
        <div className="space-y-4">
          <div className="space-y-2">
            <span className={labelCls}>Closure</span>
            <Segmented
              aria-label="Closure"
              value={closure}
              onChange={setClosure}
              options={[
                { value: 'none', label: 'None' },
                { value: 'lid', label: 'Lid' },
                { value: 'sleeve', label: 'Sleeve' },
                { value: 'hinged', label: 'Hinged' },
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {{
                none: 'Open top.',
                lid: 'A cap that sits on top of the box.',
                sleeve: 'An open-ended cover the box slides in and out of, like a matchbox drawer.',
                hinged: 'A lid that snaps onto hinge knuckles on the back edge. Nothing extra to print.',
              }[closure]}
            </p>
          </div>

          {closure !== 'none' && (
            <>
              <SwitchRow
                label={isSleeveStyle ? 'Preview box inside sleeve' : 'Preview lid in place'}
                checked={previewInPlace}
                onChange={onPreviewInPlaceChange}
              />

              {isSleeveStyle && (
                <div className="space-y-2">
                  <span className={labelCls}>Slide direction</span>
                  <Segmented
                    aria-label="Sleeve slide axis"
                    value={params.sleeveAxis}
                    onChange={(v) => updateParam('sleeveAxis', v)}
                    options={[
                      { value: 'width', label: 'Sides', color: AXIS.width },
                      { value: 'depth', label: 'Front', color: AXIS.depth },
                      { value: 'height', label: 'Top', color: AXIS.height },
                    ]}
                  />
                  <p className="text-xs text-muted-foreground">
                    Which way the box slides in and out: through the front, through the sides, or down from the top. The colours match the size sliders.
                    {params.sleeveAxis === 'height' && ' Top makes a cover that slides down over the box; print it open side down.'}
                    {params.sleeveAxis === 'height' && params.gridfinity && ` The cover stops ${GF_BASE_H} mm above the foot so it clears a baseplate.`}
                  </p>
                  {params.sleeveAxis === 'height' && (() => {
                    const coverMax = sleeveCoverMax(params)
                    const coverMin = Math.min(5, coverMax)
                    const cover = params.sleeveCoverHeight > 0 ? Math.min(params.sleeveCoverHeight, coverMax) : coverMax
                    return (
                      <SliderField
                        label="Cover height"
                        unit="mm"
                        min={coverMin}
                        max={coverMax}
                        step={0.5}
                        value={cover}
                        onChange={(v) => updateParam('sleeveCoverHeight', v >= coverMax ? 0 : v)}
                        hint="How far down the box the cover reaches. Max covers the whole box; less works like a lid."
                      />
                    )
                  })()}
                </div>
              )}

              {isSleeveStyle && params.sleeveAxis !== 'height' && (
                <div className="space-y-2">
                  <SliderField label="Drawers" min={1} max={MAX_DRAWERS} step={1} value={drawers}
                    onChange={(v) => updateParam('sleeveDrawers', v)}
                    hint="How many boxes the sleeve holds, one above the other." />
                  {drawers > 1 && (
                    <p className="text-xs text-muted-foreground">
                      Print {drawers} copies of the box and one sleeve, {fmt(sleeve.h)} mm tall. Stand the sleeve on its closed end so the shelves print without supports.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-0">
                {showTolerance && (
                  <Group
                    title="Fit"
                    defaultOpen
                    summary={`${toleranceValue} mm tolerance`}
                  >
                    {showTolerance && (
                      <SliderField
                        label="Fit tolerance"
                        unit="mm"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={toleranceValue}
                        onChange={(value) => updateParam(isSleeveStyle ? 'sleeveTolerance' : 'lidTolerance', value)}
                        hint={isSleeveStyle
                          ? 'Gap between the box and the sleeve interior. Lower is tighter; raise it if the box is hard to slide.'
                          : `Gap between the lid's ${closure === 'hinged' ? 'insert' : 'lip'} and the box walls. Lower is tighter; raise it if the lid is hard to put on${closure === 'hinged' ? ' or to swing open' : ''}.`}
                      />
                    )}
                    {closure === 'lid' && (
                      <SliderField
                        label="Lip height"
                        unit="mm"
                        min={2}
                        max={20}
                        step={0.5}
                        value={params.lidHeight}
                        onChange={(value) => updateParam('lidHeight', value)}
                        hint="How far the lid's inner lip reaches down into the box. A taller lip grips better but takes interior space."
                      />
                    )}
                    {isSleeveStyle && (
                      <SwitchRow
                        label={params.sleeveAxis === 'height' ? 'Finger cutout in the cover' : 'Finger cutout on the drawer'}
                        checked={params.sleeveCutout}
                        onChange={(v) => updateParam('sleeveCutout', v)}
                      />
                    )}
                  </Group>
                )}

                {closure === 'hinged' && (
                  <Group title="Hinge" defaultOpen summary={`${params.hingeCount} hinge${params.hingeCount === 1 ? '' : 's'}`}>
                    <SliderField label="Number of hinges" min={1} max={3} value={params.hingeCount}
                      onChange={(value) => updateParam('hingeCount', value)} />
                    <SliderField label="Barrel diameter" unit="mm" min={6} max={14} step={0.5} value={params.hingeDiameter}
                      onChange={(value) => updateParam('hingeDiameter', value)}
                      hint="Outer diameter of the hinge knuckles on the box's back edge." />
                    <SliderField label="Axle diameter" unit="mm" min={2} max={5} step={0.5} value={params.hingePinDiameter}
                      onChange={(value) => updateParam('hingePinDiameter', value)}
                      hint="Diameter of the snap axles on the lid. Thicker is stronger but needs more force to click in." />
                    <SliderField label="Insert depth" unit="mm" min={0} max={Math.max(0.5, Math.min(15, insertMax))} step={0.5}
                      value={Math.min(params.hingeInsertDepth, Math.max(0.5, Math.min(15, insertMax)))}
                      onChange={(value) => updateParam('hingeInsertDepth', value)}
                      hint={`A rim under the lid that drops inside the box to keep it centred. 0 keeps the lid flat. It costs that much interior height. The lid swings on the back edge, so the deepest rim that still opens is ${insertMax} mm for this fit tolerance and wall thickness; a looser tolerance or thinner walls allow more.`} />
                    <p className="text-xs text-muted-foreground">
                      Press the lid's axle stubs straight down into the box knuckles until they click. Pull straight up to remove. The lid prints face-down, no supports needed.
                    </p>
                  </Group>
                )}

                {stackingApplies(params) && (
                  <Group title="Stacking" summary={!params.stackPockets ? 'Off' : stackMethod === 'foot' ? 'One lid' : params.stackPegStyle === 'press' ? 'Press-in pegs' : 'Built-in pegs'}>
                    <SwitchRow
                      label="Stackable boxes"
                      checked={params.stackPockets}
                      onChange={(v) => {
                        updateParam('stackPockets', v)
                        // The preview shows how they stack once the lid is on
                        if (v) onPreviewInPlaceChange(true)
                      }}
                    />
                    {params.stackPockets && !params.includeHinge && (
                      <>
                        <Segmented
                          aria-label="Stacking method"
                          value={params.stackMethod}
                          onChange={(v) => updateParam('stackMethod', v)}
                          options={[
                            { value: 'pegs', label: 'A lid on each' },
                            { value: 'foot', label: 'One lid on top' },
                          ]}
                        />
                      </>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {stackMethod === 'foot' && params.stackPockets
                        ? 'A foot under each box drops into the open box below, so only the top box needs the lid. Prints upright, no supports. The box height includes the foot.'
                        : 'Four pegs on each lid drop into pockets in the floor of the box stacked on it.'}
                    </p>
                    {nesting && (
                      <>
                        <SliderField label="Foot clearance" unit="mm" min={0.1} max={0.8} step={0.05} value={params.stackFootClearance}
                          onChange={(v) => updateParam('stackFootClearance', v)}
                          hint="Gap on each side between the foot and the box it drops into. Raise it if stacked boxes bind." />
                        {!foot ? (
                          <p className="text-xs text-amber-400">
                            Nothing added: the box is too short or too small for a foot.
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            The foot is {fmt(foot.height)} mm tall.
                            {hasDividers && ' It is notched for the dividers, so stacked boxes need the same layout, facing the same way.'}
                            {params.boxPattern !== 'none' && params.boxPatternFloor && ' The floor stays solid.'}
                          </p>
                        )}
                      </>
                    )}
                    {params.stackPockets && stackMethod === 'pegs' && (
                      <>
                        <Segmented
                          aria-label="Peg style"
                          value={params.stackPegStyle}
                          onChange={(v) => updateParam('stackPegStyle', v)}
                          options={[
                            { value: 'press', label: 'Press-in pegs' },
                            { value: 'builtin', label: 'Built-in pegs' },
                          ]}
                        />
                        <p className="text-xs text-muted-foreground">
                          {params.stackPegStyle === 'press'
                            ? 'Print the four pegs (Print tab) and push their tight end into the lid, with a dab of glue if loose. No supports. You can glue magnets into the pockets instead.'
                            : 'The pegs are part of the lid, with nothing to assemble. The lid prints face-down, so it needs supports under its top face.'}
                        </p>
                        <SliderField label="Pocket diameter" unit="mm" min={4} max={10} step={0.1} value={params.stackPocketDiameter}
                          onChange={(v) => updateParam('stackPocketDiameter', v)}
                          hint="The pegs are sized to match. 6.2 mm takes a 6 mm magnet." />
                        {params.stackPegStyle === 'press' && (
                          <SliderField label="Peg clearance in lid" unit="mm" min={0} max={0.3} step={0.05} value={params.stackPegClearance}
                            onChange={(v) => updateParam('stackPegClearance', v)}
                            hint="How much narrower the lid end of a peg is than its pocket. Lower grips harder; raise it if the peg will not go in." />
                        )}
                        {!pockets ? (
                          <p className="text-xs text-amber-400">
                            Nothing added: use walls of at least 1.5 mm, a bigger box or a smaller pocket.
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Pockets are {fmt(pockets.depth)} mm deep.
                            {params.stackPegStyle === 'press' && (pockets.depth < STACK_MAGNET_DEPTH - 0.01
                              ? ` For 2 mm magnets use walls of at least ${fmt(magnetWall)} mm.`
                              : ' Deep enough for 2 mm magnets; check their polarity before gluing.')}
                          </p>
                        )}
                        {pockets && params.lidText.trim() && params.lidTextStyle === 'embossed' && (
                          <p className="text-xs text-amber-400">Embossed text would hold the box above off the lid. Use engraved text.</p>
                        )}
                      </>
                    )}
                  </Group>
                )}

                <Group
                  title="Cutouts"
                  summary={params.lidPattern === 'none' ? 'None' : patternLabel(params.lidPattern)}
                >
                  {renderPatternControls(params.lidPattern, params.lidPatternSize, params.lidPatternSpacing,
                    { pattern: 'lidPattern', size: 'lidPatternSize', spacing: 'lidPatternSpacing' })}
                  <p className="text-xs text-muted-foreground">Text always keeps a solid patch around it.</p>
                </Group>

                <Group
                  title="Text"
                  summary={params.lidText.trim() ? `“${params.lidText.trim()}”` : 'None'}
                >
                  <p className="text-xs text-muted-foreground">
                    {isSleeveStyle
                      ? 'Engraved or embossed on the top wall of the sleeve.'
                      : 'Engraved or embossed on the top of the lid.'}
                  </p>
                  <input
                    type="text"
                    aria-label="Text or emoji"
                    value={params.lidText}
                    onChange={(e) => updateParam('lidText', e.target.value)}
                    placeholder="Text or emoji"
                    className={fieldCls}
                  />
                  <SliderField label="Text size" unit="mm" min={8} max={40} value={params.lidTextSize}
                    onChange={(value) => updateParam('lidTextSize', value)} />
                  <SliderField label="Text depth" unit="mm" min={0.3} max={2} step={0.1} value={params.lidTextDepth}
                    onChange={(value) => updateParam('lidTextDepth', value)} />
                  <Segmented
                    aria-label="Text style"
                    value={params.lidTextStyle}
                    onChange={(value) => updateParam('lidTextStyle', value)}
                    options={[
                      { value: 'engraved', label: 'Engraved' },
                      { value: 'embossed', label: 'Embossed' },
                    ]}
                  />
                  <div className="space-y-2">
                    <span className={labelCls} title="At 90° or 270° the text runs along the depth instead of the width.">Rotation</span>
                    <Segmented
                      aria-label="Text rotation"
                      value={params.lidTextRotation}
                      onChange={(value) => updateParam('lidTextRotation', value)}
                      options={[0, 90, 180, 270].map((deg) => ({ value: deg, label: `${deg}°` }))}
                    />
                  </div>
                </Group>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'print' && (
        <div className="space-y-0">
          <Group title="Printer plate" defaultOpen summary={`${bedX} × ${bedY} mm`}>
            <select
              aria-label="Printer preset"
              className={fieldCls}
              value={PRINTER_PRESETS.findIndex(p => p.bedX === bedX && p.bedY === bedY)}
              onChange={(e) => {
                const preset = PRINTER_PRESETS[Number(e.target.value)]
                if (preset && preset.bedX > 0) {
                  onSettingsChange({ ...settings, printerBedX: preset.bedX, printerBedY: preset.bedY })
                }
              }}
            >
              {PRINTER_PRESETS.map((preset, i) => (
                <option key={i} value={i}>
                  {preset.label}{preset.bedX > 0 ? ` · ${preset.bedX} × ${preset.bedY}` : ''}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <label className={`space-y-1.5 ${labelCls}`}>
                Plate width (mm)
                <input type="number" value={bedX} className={fieldCls}
                  onChange={(e) => onSettingsChange({ ...settings, printerBedX: Number(e.target.value) })} />
              </label>
              <label className={`space-y-1.5 ${labelCls}`}>
                Plate depth (mm)
                <input type="number" value={bedY} className={fieldCls}
                  onChange={(e) => onSettingsChange({ ...settings, printerBedY: Number(e.target.value) })} />
              </label>
            </div>
            {oversized.length > 0 ? (
              <div className="flex items-start gap-2 text-xs text-red-400 border border-red-500/40 bg-red-500/10 rounded-md p-3">
                <AlertTriangle className="h-4 w-4 mt-px shrink-0" />
                <p>
                  {oversized.map(f => `${f.name} (${f.w} × ${f.d} mm)`).join(' and ')} won't fit this plate, even rotated.
                </p>
              </div>
            ) : !partsFitTogether ? (
              <div className="flex items-start gap-2 text-xs text-amber-400 border border-amber-500/40 bg-amber-500/10 rounded-md p-3">
                <AlertTriangle className="h-4 w-4 mt-px shrink-0" />
                <p>
                  {footprints.map(f => f.name).join(' and ')} each fit this plate, but not together. Print them one at a time.
                </p>
              </div>
            ) : (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                {footprints.length > 1 ? 'The box and lid fit the plate together.' : 'The box fits the plate.'}
              </p>
            )}
            <SwitchRow
              label="Auto-arrange parts"
              checked={settings.autoArrange}
              onChange={(autoArrange) => onSettingsChange({ ...settings, autoArrange })}
            />
            <p className="text-xs text-muted-foreground -mt-2">
              Lays the box and lid out next to each other on the plate in the preview, turning a part a quarter turn only when that is what makes it fit.
            </p>
          </Group>

          <Group title="Material and parts" defaultOpen summary={settings.filament}>
            <Segmented
              aria-label="Filament"
              value={settings.filament}
              onChange={(filament) => onSettingsChange({ ...settings, filament })}
              options={FILAMENTS.map(f => ({ value: f.value, label: f.value }))}
            />
            <div className="rounded-lg border divide-y">
              {([
                { name: 'Box', dims: `${fmt(params.width)}×${fmt(params.depth)}×${fmt(params.height)}${drawers > 1 ? ` · print ${drawers}` : ''}`, volume: boxVolume * drawers, onExport: onExportBox },
                ...(params.includeLid
                  ? [{
                      name: isSleeveStyle ? 'Sleeve' : 'Lid',
                      dims: isSleeveStyle ? `${fmt(sleeve.w)}×${fmt(sleeve.d)}×${fmt(sleeve.h)}` : `${fmt(params.width)}×${fmt(params.depth)}`,
                      volume: lidVolume,
                      onExport: onExportLid,
                    }]
                  : []),
                ...(pegVolume > 0 ? [{ name: 'Pegs', dims: '4 pieces', volume: pegVolume, onExport: onExportPegs }] : []),
              ]).map((part) => (
                <div key={part.name} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="w-12">{part.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{part.dims}</span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground">
                    {part.volume > 0 ? `≈ ${formatGrams(part.volume, settings.filament)} g` : ''}
                  </span>
                  <button
                    className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent"
                    aria-label={`Export ${part.name} STL`}
                    title={`Export ${part.name} STL`}
                    onClick={part.onExport}
                  >
                    <Download className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Weights are for a solid part; real prints use less with infill.</p>
          </Group>

          <Group
            title="Gridfinity baseplate"
            summary={`${params.baseplateX}×${params.baseplateY} cells`}
          >
            <SliderField label="Cells wide" min={1} max={8} step={1} color={AXIS.width} value={params.baseplateX}
              onChange={(v) => updateParam('baseplateX', v)} />
            <SliderField label="Cells deep" min={1} max={8} step={1} color={AXIS.depth} value={params.baseplateY}
              onChange={(v) => updateParam('baseplateY', v)} />
            <div className="flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
              <span className="font-mono text-xs text-muted-foreground">
                {params.baseplateX * GF_PITCH} × {params.baseplateY * GF_PITCH} × 4.65 mm
              </span>
              <button
                className="ml-auto p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent"
                aria-label="Export baseplate STL"
                title="Export baseplate STL"
                onClick={onExportBaseplate}
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              A plain baseplate (no magnets or screws) on the {GF_PITCH} mm grid, open at the bottom. It exports on its own and is not shown in the preview.
            </p>
          </Group>
        </div>
      )}

      {startFromOpen && (
        <StartFromDialog
          params={params}
          onParamsChange={onParamsChange}
          onClose={() => setStartFromOpen(false)}
        />
      )}
    </div>
  )
}
