import { Suspense, lazy, useEffect } from 'react';
import {
  ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Box, Boxes, ClipboardList, Columns2, Download, Eye, FileDiff, Printer, FileBraces, FilePlus, FolderOpen, History, ImagePlus, Keyboard, LayoutGrid, Map as MapIcon, Menu, PanelLeftOpen, PanelRightOpen, Redo2, Save, Share2, SquarePen, TriangleAlert, Undo2, Warehouse, X,
} from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { ViewMode } from '@/editor/editor';
import { HelpDialog } from './HelpDialog';
import { PlanView } from './PlanView';
import { PropertiesPanel } from './PropertiesPanel';
import { ReadingsDialog } from './ReadingsDialog';
import { DrawingDialog } from './DrawingDialog';
import { FinnWmsDialog } from './FinnWmsDialog';
import { BriefDialog } from './BriefDialog';
import { ShareDialog } from './ShareDialog';
import { PrintDialog } from './PrintSheet';
import { BomDialog, CompareDialog } from './DrawingsDialogs';
import { SAMPLES } from '@/editor/samples';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';
import { useEditor } from './useEditor';
import { useThemeMode } from './useTheme';

// three.js is most of the bundle, so the 3D view loads on its own.
const View3D = lazy(() => import('./View3D').then((m) => ({ default: m.View3D })));

const iconButton = 'inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/40 hover:text-foreground disabled:pointer-events-none disabled:opacity-40';

const VIEWS: { value: ViewMode; label: string; icon: typeof MapIcon }[] = [
  { value: 'plan', label: 'Plan', icon: MapIcon },
  { value: 'split', label: 'Split', icon: Columns2 },
  { value: '3d', label: '3D', icon: Box },
];

const ago = (at: number) => {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

/** Sites kept in this browser, newest first: the copy as you left it, or the file when it was too big. */
function RecentMenu() {
  const ed = useEditor();
  const list = ed.recentFiles;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={!list.length}><History />Recent</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-80">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Kept in this browser, never uploaded</DropdownMenuLabel>
        {list.map((r) => {
          const current = r.key === ed.currentKey;
          return (
            <DropdownMenuItem key={r.key} onClick={() => void ed.openRecent(r.key)} disabled={current} className="items-start">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.name}{current && ' (open)'}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {r.fileName} · {size(r.bytes)} · {ago(r.at)}{r.unsaved && r.kept ? ' · changes not saved to the file' : ''}{!r.kept ? ' · too big to keep: opens the file' : ''}
                </span>
              </span>
              {!current && (
                <span role="button" tabIndex={-1} aria-label={`Forget ${r.fileName}`} title="Forget it (removes the browser's copy, not your file)"
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); void ed.forgetRecent(r.key); }}>
                  <X className="h-3.5 w-3.5" />
                </span>
              )}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** Drawings for contractors and suppliers: a printed sheet, the bill of materials, and what changed since a saved file. */
function DrawingsMenu({ viewer = false }: { viewer?: boolean }) {
  const ed = useEditor();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button aria-label="Drawings" type="button" title="Print a sheet, the bill of materials, compare with a saved file" className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted/40 hover:text-foreground sm:px-3">
          <Printer className="h-4 w-4" />
          <span className="hidden lg:inline">Drawings</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={viewer ? 'end' : 'start'} className="w-64">
        <DropdownMenuItem onClick={() => ed.setDrawings('print')}><Printer />Print or save as PDF<DropdownMenuShortcut>⌘P</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem onClick={() => ed.setDrawings('bom')}><ClipboardList />Bill of materials</DropdownMenuItem>
        <DropdownMenuItem onClick={() => ed.setDrawings('compare')}><FileDiff />Compare with a saved file</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Plan, Split or 3D. */
function ViewToggle() {
  const ed = useEditor();
  return (
    <div className="mx-1 flex rounded-md border border-border p-0.5" role="group" aria-label="View">
      {VIEWS.map((v) => {
        const Icon = v.icon;
        return (
          <button
            key={v.value}
            type="button"
            onClick={() => ed.setView(v.value)}
            aria-pressed={ed.view === v.value}
            aria-label={v.label}
            title={v.label}
            className={cn('inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium transition-colors md:px-2.5', ed.view === v.value ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground')}
          >
            <Icon className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">{v.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Loads in 3D, units, keys, the properties drawer and the theme: in the editor's header and the viewer's. */
function ViewButtons() {
  const ed = useEditor();
  const theme = useThemeMode();
  const ThemeIcon = theme.Icon;
  return (
    <>
      <button type="button" className={cn(iconButton, 'hidden sm:inline-flex', ed.showLoads && 'text-primary')} onClick={() => ed.setShowLoads(!ed.showLoads)} title="Show pallets and loads in 3D (L)" aria-pressed={ed.showLoads} aria-label="Show loads"><Boxes className="h-4 w-4" /></button>
      <button type="button" className="inline-flex h-9 items-center rounded-md px-2 text-xs font-semibold text-muted-foreground hover:bg-muted/40 hover:text-foreground" onClick={() => ed.setUnits(ed.units === 'metric' ? 'imperial' : 'metric')} title="Units" aria-label={ed.units === 'metric' ? 'Units: millimetres. Switch to feet and inches' : 'Units: feet and inches. Switch to millimetres'}>
        {ed.units === 'metric' ? 'mm' : 'ft-in'}
      </button>
      <button type="button" className={cn(iconButton, 'hidden sm:inline-flex')} onClick={() => ed.setHelp(true)} title="Keys and mouse (?)" aria-label="Keys and mouse"><Keyboard className="h-4 w-4" /></button>
      <button type="button" className={cn(iconButton, 'relative lg:hidden', ed.propsOpen && 'text-primary')} onClick={() => ed.setDrawer('props', !ed.propsOpen)} title="Properties and checks" aria-label="Properties and checks" aria-pressed={ed.propsOpen}>
        <PanelRightOpen className="h-4 w-4" />
        {ed.selection.length > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />}
      </button>
      <button type="button" className={cn(iconButton, 'hidden sm:inline-flex')} onClick={theme.cycle} title={`Theme: ${theme.label}`} aria-label={`Theme: ${theme.label}`}><ThemeIcon className="h-4 w-4" /></button>
    </>
  );
}

/** The viewer's header: the site's name, open a file, the views, and Edit a copy. No tools, nothing that changes it. */
function ViewerHeader() {
  const ed = useEditor();
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur md:px-4">
      <Logo size="sm" className="mr-1 shrink-0 lg:mr-2" wordClassName="hidden lg:inline" />
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground" title="A read-only view: nothing here changes the layout or is kept in this browser">
        <Eye className="h-3.5 w-3.5" /><span className="hidden sm:inline">View only</span>
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{ed.layout.elements.length ? ed.layout.name : ''}</span>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <button type="button" className={iconButton} onClick={() => void ed.open()} title="Open a layout file to view (Ctrl or Cmd+O)" aria-label="Open a layout file"><FolderOpen className="h-4 w-4" /></button>
        {ed.layout.elements.length > 0 && <DrawingsMenu viewer />}
        <ViewToggle />
        <ViewButtons />
        <button type="button" onClick={() => ed.editCopy()} title="Edit a copy of this layout in FinnDraw, kept in this browser"
          className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90">
          <SquarePen className="h-3.5 w-3.5" /><span className="hidden sm:inline">Edit a copy</span>
        </button>
      </div>
    </header>
  );
}

/** The header while two files are compared on the plan: which two, the views, and Back to the open site. */
function CompareHeader() {
  const ed = useEditor();
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur md:px-4">
      <Logo size="sm" className="mr-1 shrink-0 lg:mr-2" wordClassName="hidden lg:inline" />
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground" title="Two files compared: the later one is shown read-only, with what changed since the earlier one coloured">
        <FileDiff className="h-3.5 w-3.5" /><span className="hidden sm:inline">Comparing</span>
      </span>
      <span className="min-w-0 flex-1 truncate text-sm">
        <span className="text-muted-foreground">{ed.comparing?.fileName}</span>
        <span className="px-1.5 text-muted-foreground" aria-hidden>to</span>
        <span className="font-medium">{ed.comparingFiles}</span>
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <DrawingsMenu viewer />
        <ViewToggle />
        <ViewButtons />
        <button type="button" onClick={() => ed.endFileComparison()} title="Stop comparing and go back to the site you had open"
          className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90">
          <ArrowLeft className="h-3.5 w-3.5" /><span className="hidden sm:inline">Back to my site</span>
        </button>
      </div>
    </header>
  );
}

export function App() {
  const ed = useEditor();

  useEffect(() => {
    window.addEventListener('keydown', ed.onKeyDown);
    window.addEventListener('keyup', ed.onKeyUp);
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!ed.safeToClose) e.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('keydown', ed.onKeyDown);
      window.removeEventListener('keyup', ed.onKeyUp);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [ed]);

  useEffect(() => {
    document.title = ed.comparingFiles ? `Comparing ${ed.comparing?.fileName ?? ''} and ${ed.comparingFiles} · FinnDraw`
      : ed.readOnly ? `${ed.layout.elements.length ? ed.layout.name : 'Viewer'} · FinnDraw (view only)` : `${ed.layout.name} · FinnDraw`;
  }, [ed.layout.name, ed.readOnly, ed.layout.elements.length, ed.comparingFiles, ed.comparing]);

  return (
    <div className="flex h-full flex-col bg-background font-sans text-foreground">
      {ed.comparingFiles ? <CompareHeader /> : ed.readOnly ? <ViewerHeader /> : <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur md:px-4">
        <button type="button" className={cn(iconButton, 'shrink-0 md:hidden')} onClick={() => ed.setDrawer('tools', true)} title="Tools and the site's elements" aria-label="Open the tools panel"><PanelLeftOpen className="h-4 w-4" /></button>
        <Logo size="sm" className="mr-1 hidden shrink-0 sm:inline-flex lg:mr-2" wordClassName="hidden lg:inline" />
        <DropdownMenu onOpenChange={(o) => { if (o) void ed.refreshRecent(); }}>
          <DropdownMenuTrigger asChild>
            <button aria-label="File" type="button" className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted/40 hover:text-foreground sm:px-3">
              <Menu className="h-4 w-4" />
              <span className="hidden sm:inline">File</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuItem onClick={() => ed.newLayout()}><FilePlus />New site</DropdownMenuItem>
            <DropdownMenuItem onClick={() => ed.open()}><FolderOpen />Open<DropdownMenuShortcut>⌘O</DropdownMenuShortcut></DropdownMenuItem>
            <RecentMenu />
            <DropdownMenuItem onClick={() => ed.setBrief(true)}><LayoutGrid />New site from a brief</DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Warehouse />Open a sample</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-64">
                {SAMPLES.map((x) => <DropdownMenuItem key={x.id} onClick={() => void ed.loadSample(x.id)}>{x.title.replace(/^The /, '').replace(/^./, (c) => c.toUpperCase())}</DropdownMenuItem>)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => ed.addPicture()}><ImagePlus />Trace over a picture or DXF<DropdownMenuShortcut>I</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => ed.save()}><Save />Save<DropdownMenuShortcut>⌘S</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuItem onClick={() => ed.save(true)}><Save />Save as<DropdownMenuShortcut>⇧⌘S</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => ed.exportLayout()}><FileBraces />Download the layout JSON</DropdownMenuItem>
            <DropdownMenuItem onClick={() => ed.setShare(true)}><Share2 />Share a view</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-label="FinnWMS" type="button" className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted/40 hover:text-foreground sm:px-3">
              <Warehouse className="h-4 w-4" />
              <span className="hidden lg:inline">FinnWMS</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuItem onClick={() => ed.setFinnWmsDialog('send')}><ArrowUpFromLine />Set up a FinnWMS facility from this</DropdownMenuItem>
            <DropdownMenuItem onClick={() => ed.exportWms()}><Download />Download the FinnWMS export</DropdownMenuItem>
            <DropdownMenuItem onClick={() => ed.exportLayoutForWms()}><FileBraces />Download the layout for FinnWMS</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => ed.setFinnWmsDialog('open')}><ArrowDownToLine />Open a layout from FinnWMS</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DrawingsMenu />

        <div className="hidden min-w-0 flex-1 items-center gap-2 sm:flex">
          <span className="truncate text-sm font-medium">{ed.layout.name}</span>
          <span className="hidden truncate text-xs text-muted-foreground xl:inline">{ed.fileName}</span>
          {ed.dirty && !ed.keepWarning && <span className="h-2 w-2 shrink-0 rounded-full bg-warning" title="Not saved to a file yet (it's kept in this browser)" />}
        </div>
        {ed.keepWarning && ed.dirty && (
          <button type="button" onClick={() => ed.save()} title={ed.keepWarning}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2.5 text-xs font-medium text-foreground hover:bg-warning/20">
            <TriangleAlert className="h-3.5 w-3.5 text-warning" />
            <span className="hidden md:inline">{ed.keepState.state === 'unavailable' ? 'Not kept in this browser: save to a file' : 'Too big to keep in this browser: save to a file'}</span>
            <span className="md:hidden">Save to a file</span>
          </button>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button type="button" className={iconButton} onClick={() => ed.undo()} disabled={!ed.canUndo} title="Undo (Ctrl or Cmd+Z)" aria-label="Undo"><Undo2 className="h-4 w-4" /></button>
          <button type="button" className={cn(iconButton, 'hidden sm:inline-flex')} onClick={() => ed.redo()} disabled={!ed.canRedo} title="Redo (Ctrl or Cmd+Shift+Z)" aria-label="Redo"><Redo2 className="h-4 w-4" /></button>

          <ViewToggle />
          <ViewButtons />
        </div>
      </header>}

      <div className="flex min-h-0 flex-1">
        {!ed.readOnly && <Sidebar />}
        <main className="flex min-w-0 flex-1">
          {(ed.view === 'plan' || ed.view === 'split') && (
            <div className={cn('min-w-0 flex-1', ed.view === 'split' && 'border-r border-border')}>
              <PlanView />
            </div>
          )}
          {(ed.view === '3d' || ed.view === 'split') && (
            <div className="min-w-0 flex-1">
              <Suspense fallback={<div className="flex h-full items-center justify-center bg-canvas text-sm text-muted-foreground">Loading the 3D view</div>}>
                <View3D />
              </Suspense>
            </div>
          )}
        </main>
        <PropertiesPanel />
      </div>
      <StatusBar />
      <HelpDialog open={ed.helpOpen} onOpenChange={(o) => ed.setHelp(o)} />
      <ReadingsDialog />
      <DrawingDialog />
      <FinnWmsDialog />
      <BriefDialog />
      <ShareDialog />
      <PrintDialog />
      <BomDialog />
      <CompareDialog />
    </div>
  );
}
