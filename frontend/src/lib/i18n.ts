import type { AppLanguage } from "../types";

export const TRANSLATIONS = {
  en: {
    // Sidebar & Sections
    dataSource: "Drives & Folders",
    drivesFolders: "Drives & Folders",
    scanCustomFolder: "Scan Custom Folder...",
    standardMode: "Standard Mode",
    safeUserAccess: "Safe user-level access",
    adminMode: "Admin Mode",
    elevatedAccess: "Elevated system access",
    workspace: "Workspace",
    safetyAudit: "Safety & Audit",
    localFolder: "Local Folder",
    importFullDrive: "Full-Drive Script / Import",
    navOverview: "Overview & Map",
    navQuickClean: "Quick Clean",
    navProjects: "Dev Projects",
    navExplorer: "Explorer & Bloat",
    navTrends: "Trends & Diff",
    navSystem: "System & RAM",
    navExclusions: "Always Keep",
    navHistory: "Cleanup Log",
    navSettings: "Settings",
    // Top bar
    scanLocalFolder: "Scan Local Folder",
    quickJump: "Quick Jump...",
    // Overview
    overviewTitle: "Storage Overview & Visual Disk Map",
    saveSnapshot: "Save Snapshot",
    aiCleanupPlan: "AI Cleanup Plan",
    exportCsv: "Export CSV",
    exportJson: "Export JSON",
    indexedFootprint: "Indexed Footprint",
    safeReclaimable: "Safe Reclaimable",
    recentSnapshotDelta: "Recent Snapshot Delta",
    scanSourceActions: "Scan Source Actions",
    openQuickClean: "Open Quick Clean",
    fullDriveScript: "Full-Drive Script",
    importReport: "Import Report",
    storageComposition: "Storage Composition by Category",
    // What-If Banner
    whatIfActive: "What-If Space Preview",
    projectedFootprint: "Projected Footprint",
    stagedSavings: "Staged Savings",
    clearBasket: "Clear",
    reviewAndClean: "Review & Clean",
    // Quick Clean
    quickCleanTitle: "Quick Clean",
    addCustomFolder: "Add Custom Folder",
    rescan: "Rescan",
    selectSafe: "Select Safe",
    clear: "Clear",
    // Projects
    projectsTitle: "Dev Workspace & Stale Project Auditor",
    projectsSubtitle: "Automatically detects software repositories, compares source vs. rebuildable cache weight, and clears idle build folders.",
    detectedProjects: "Detected Projects",
    rebuildableCaches: "Rebuildable Caches",
    staleCaches90d: "Stale Bloat (>90d)",
    selectAllStale: "Stage Stale (>90d)",
    cleanSelectedCaches: "Review & Clean Caches",
    // Explorer
    explorerTitle: "Explorer, Bloat & Duplicates",
    largestFiles: "Largest Files",
    devCacheBloat: "Dev & Cache Bloat",
    exactDuplicates: "Exact SHA-256",
    fuzzyDuplicates: "Versioned & Copy Clones",
    // Trends
    trendsTitle: "Storage Trends & Scan-to-Scan Diff",
    explainGrowthAi: "AI Explain & Plan",
    // System
    systemTitle: "System Storage & RAM Telemetry",
    // Safety
    exclusionsTitle: "Always Keep (Protected Exclusions)",
    historyTitle: "Cleanup Audit Log & Undo",
    settingsTitle: "Settings & Local Data",
    appearance: "Appearance",
    language: "Language",
    // Collector
    collectorTitle: "Full-Drive Scan Collector & Report Import",
  },
  es: {
    dataSource: "Unidades y Carpetas",
    drivesFolders: "Unidades y Carpetas",
    scanCustomFolder: "Escanear Carpeta...",
    standardMode: "Modo Estándar",
    safeUserAccess: "Acceso seguro de usuario",
    adminMode: "Modo Admin",
    elevatedAccess: "Acceso elevado del sistema",
    workspace: "Espacio de Trabajo",
    safetyAudit: "Seguridad y Auditoría",
    localFolder: "Carpeta Local",
    importFullDrive: "Script Disco / Importar",
    navOverview: "Resumen y Mapa",
    navQuickClean: "Limpieza Rápida",
    navProjects: "Proyectos Dev",
    navExplorer: "Explorador y Bloat",
    navTrends: "Tendencias y Diff",
    navSystem: "Sistema y RAM",
    navExclusions: "Conservar Siempre",
    navHistory: "Registro y Deshacer",
    navSettings: "Configuración",
    scanLocalFolder: "Escanear Carpeta",
    quickJump: "Salto rápido...",
    overviewTitle: "Resumen de Almacenamiento y Mapa Visual",
    saveSnapshot: "Guardar Instantánea",
    aiCleanupPlan: "Plan de Limpieza IA",
    exportCsv: "Exportar CSV",
    exportJson: "Exportar JSON",
    indexedFootprint: "Espacio Indexado",
    safeReclaimable: "Recuperable Seguro",
    recentSnapshotDelta: "Cambio Reciente",
    scanSourceActions: "Acciones de Origen",
    openQuickClean: "Abrir Limpieza Rápida",
    fullDriveScript: "Script Disco Completo",
    importReport: "Importar Informe",
    storageComposition: "Composición por Categoría",
    whatIfActive: "Vista Previa de Ahorro",
    projectedFootprint: "Espacio Proyectado",
    stagedSavings: "Ahorro Seleccionado",
    clearBasket: "Limpiar",
    reviewAndClean: "Revisar y Limpiar",
    quickCleanTitle: "Limpieza Rápida",
    addCustomFolder: "Añadir Carpeta",
    rescan: "Reescanear",
    selectSafe: "Seleccionar Seguros",
    clear: "Limpiar",
    projectsTitle: "Auditor de Proyectos y Cachés Obsoletos",
    projectsSubtitle: "Detecta repositorios de software, compara código fuente frente a cachés reconstruibles y limpia compilaciones inactivas.",
    detectedProjects: "Proyectos Detectados",
    rebuildableCaches: "Cachés Reconstruibles",
    staleCaches90d: "Inactivos (>90d)",
    selectAllStale: "Marcar Inactivos (>90d)",
    cleanSelectedCaches: "Revisar y Limpiar Cachés",
    explorerTitle: "Explorador, Bloat y Duplicados",
    largestFiles: "Archivos Grandes",
    devCacheBloat: "Cachés y Compilación",
    exactDuplicates: "Duplicados SHA-256",
    fuzzyDuplicates: "Versiones y Copias",
    trendsTitle: "Tendencias y Comparación de Escaneos",
    explainGrowthAi: "Analizar Crecimiento IA",
    systemTitle: "Almacenamiento del Sistema y RAM",
    exclusionsTitle: "Conservar Siempre (Exclusiones)",
    historyTitle: "Registro de Limpieza y Deshacer",
    settingsTitle: "Configuración y Datos Locales",
    appearance: "Apariencia",
    language: "Idioma",
    collectorTitle: "Recolector de Disco Completo e Importación",
  },
  fr: {
    dataSource: "Disques et Dossiers",
    drivesFolders: "Disques et Dossiers",
    scanCustomFolder: "Scanner un Dossier...",
    standardMode: "Mode Standard",
    safeUserAccess: "Accès utilisateur sûr",
    adminMode: "Mode Admin",
    elevatedAccess: "Accès système élevé",
    workspace: "Espace de Travail",
    safetyAudit: "Sécurité et Audit",
    localFolder: "Dossier Local",
    importFullDrive: "Script Disque / Importer",
    navOverview: "Vue & Carte Disque",
    navQuickClean: "Nettoyage Rapide",
    navProjects: "Projets Dev",
    navExplorer: "Explorateur & Bloat",
    navTrends: "Tendances & Diff",
    navSystem: "Système & RAM",
    navExclusions: "Toujours Garder",
    navHistory: "Journal & Annuler",
    navSettings: "Paramètres",
    scanLocalFolder: "Scanner un Dossier",
    quickJump: "Accès rapide...",
    overviewTitle: "Aperçu du Stockage et Carte Visuelle",
    saveSnapshot: "Enregistrer Instantané",
    aiCleanupPlan: "Plan Nettoyage IA",
    exportCsv: "Exporter CSV",
    exportJson: "Exporter JSON",
    indexedFootprint: "Espace Indexé",
    safeReclaimable: "Récupérable Sûr",
    recentSnapshotDelta: "Variation Récente",
    scanSourceActions: "Actions de Source",
    openQuickClean: "Ouvrir Nettoyage",
    fullDriveScript: "Script Disque Complet",
    importReport: "Importer Rapport",
    storageComposition: "Répartition par Catégorie",
    whatIfActive: "Simulation d'Espace",
    projectedFootprint: "Espace Projeté",
    stagedSavings: "Gain Sélectionné",
    clearBasket: "Vider",
    reviewAndClean: "Vérifier & Nettoyer",
    quickCleanTitle: "Nettoyage Rapide",
    addCustomFolder: "Ajouter Dossier",
    rescan: "Rescanner",
    selectSafe: "Sélection Sûre",
    clear: "Effacer",
    projectsTitle: "Auditeur de Projets & Caches Inactifs",
    projectsSubtitle: "Détecte automatiquement vos dépôts, compare le code source aux caches reconstructibles et nettoie les builds anciens.",
    detectedProjects: "Projets Détectés",
    rebuildableCaches: "Caches Reconstructibles",
    staleCaches90d: "Inactifs (>90j)",
    selectAllStale: "Marquer Inactifs (>90j)",
    cleanSelectedCaches: "Nettoyer les Caches",
    explorerTitle: "Explorateur, Bloat & Doublons",
    largestFiles: "Gros Fichiers",
    devCacheBloat: "Caches Dev & Build",
    exactDuplicates: "Doublons SHA-256",
    fuzzyDuplicates: "Versions & Copies",
    trendsTitle: "Tendances & Comparaison d'Instantanés",
    explainGrowthAi: "Analyser par IA",
    systemTitle: "Stockage Système & Télémétrie RAM",
    exclusionsTitle: "Toujours Garder (Exclusions)",
    historyTitle: "Journal de Nettoyage & Annulation",
    settingsTitle: "Paramètres & Données Locales",
    appearance: "Apparence",
    language: "Langue",
    collectorTitle: "Collecteur Disque Complet & Importation",
  },
  de: {
    dataSource: "Laufwerke & Ordner",
    drivesFolders: "Laufwerke & Ordner",
    scanCustomFolder: "Ordner Scannen...",
    standardMode: "Standardmodus",
    safeUserAccess: "Sicherer Benutzerzugriff",
    adminMode: "Admin-Modus",
    elevatedAccess: "Erhöhter Systemzugriff",
    workspace: "Arbeitsbereich",
    safetyAudit: "Sicherheit & Protokoll",
    localFolder: "Lokaler Ordner",
    importFullDrive: "Komplett-Skript / Import",
    navOverview: "Übersicht & Karte",
    navQuickClean: "Schnellbereinigung",
    navProjects: "Dev-Projekte",
    navExplorer: "Explorer & Bloat",
    navTrends: "Trends & Diff",
    navSystem: "System & RAM",
    navExclusions: "Immer Behalten",
    navHistory: "Verlauf & Undo",
    navSettings: "Einstellungen",
    scanLocalFolder: "Ordner Scannen",
    quickJump: "Schnellsprung...",
    overviewTitle: "Speicherübersicht & Visuelle Festplattenkarte",
    saveSnapshot: "Snapshot Speichern",
    aiCleanupPlan: "KI-Bereinigungsplan",
    exportCsv: "CSV Exportieren",
    exportJson: "JSON Exportieren",
    indexedFootprint: "Indexierter Speicher",
    safeReclaimable: "Sicher Bereinigbar",
    recentSnapshotDelta: "Letzte Änderung",
    scanSourceActions: "Quellen-Aktionen",
    openQuickClean: "Schnellbereinigung",
    fullDriveScript: "Komplett-Scan-Skript",
    importReport: "Bericht Importieren",
    storageComposition: "Speicherverteilung nach Kategorie",
    whatIfActive: "Was-wäre-wenn Vorschau",
    projectedFootprint: "Erwartete Größe",
    stagedSavings: "Vorgemerkte Ersparnis",
    clearBasket: "Leeren",
    reviewAndClean: "Prüfen & Bereinigen",
    quickCleanTitle: "Schnellbereinigung",
    addCustomFolder: "Ordner Hinzufügen",
    rescan: "Neu Scannen",
    selectSafe: "Sichere Wählen",
    clear: "Leeren",
    projectsTitle: "Dev-Workspace & Projekt-Auditor",
    projectsSubtitle: "Erkennt Software-Repositories automatisch, vergleicht Quellcode mit regenerierbaren Caches und bereinigt alte Builds.",
    detectedProjects: "Erkannte Projekte",
    rebuildableCaches: "Regenerierbare Caches",
    staleCaches90d: "Inaktiv (>90 Tage)",
    selectAllStale: "Inaktive (>90T) Markieren",
    cleanSelectedCaches: "Caches Prüfen & Bereinigen",
    explorerTitle: "Explorer, Bloat & Duplikate",
    largestFiles: "Größte Dateien",
    devCacheBloat: "Dev- & Build-Caches",
    exactDuplicates: "Exakte SHA-256",
    fuzzyDuplicates: "Versionen & Kopien",
    trendsTitle: "Speichertrends & Snapshot-Vergleich",
    explainGrowthAi: "KI-Wachstumsanalyse",
    systemTitle: "Systemspeicher & RAM-Telemetrie",
    exclusionsTitle: "Immer Behalten (Ausschlüsse)",
    historyTitle: "Bereinigungsprotokoll & Rückgängig",
    settingsTitle: "Einstellungen & Lokale Daten",
    appearance: "Erscheinungsbild",
    language: "Sprache",
    collectorTitle: "Komplett-Laufwerk-Collector & Import",
  },
  pt: {
    dataSource: "Unidades e Pastas",
    drivesFolders: "Unidades e Pastas",
    scanCustomFolder: "Escanear Pasta...",
    standardMode: "Modo Padrão",
    safeUserAccess: "Acesso seguro de usuário",
    adminMode: "Modo Admin",
    elevatedAccess: "Acesso elevado do sistema",
    workspace: "Área de Trabalho",
    safetyAudit: "Segurança e Auditoria",
    localFolder: "Pasta Local",
    importFullDrive: "Script Disco / Importar",
    navOverview: "Visão Geral e Mapa",
    navQuickClean: "Limpeza Rápida",
    navProjects: "Projetos Dev",
    navExplorer: "Explorador e Bloat",
    navTrends: "Tendências e Diff",
    navSystem: "Sistema e RAM",
    navExclusions: "Manter Sempre",
    navHistory: "Histórico e Desfazer",
    navSettings: "Configurações",
    scanLocalFolder: "Escanear Pasta",
    quickJump: "Salto rápido...",
    overviewTitle: "Visão Geral de Armazenamento e Mapa Visual",
    saveSnapshot: "Salvar Snapshot",
    aiCleanupPlan: "Plano de Limpeza IA",
    exportCsv: "Exportar CSV",
    exportJson: "Exportar JSON",
    indexedFootprint: "Espaço Indexado",
    safeReclaimable: "Recuperável Seguro",
    recentSnapshotDelta: "Variação Recente",
    scanSourceActions: "Ações de Origem",
    openQuickClean: "Abrir Limpeza Rápida",
    fullDriveScript: "Script Disco Inteiro",
    importReport: "Importar Relatório",
    storageComposition: "Composição por Categoria",
    whatIfActive: "Simulação de Espaço",
    projectedFootprint: "Espaço Projetado",
    stagedSavings: "Economia Selecionada",
    clearBasket: "Limpar",
    reviewAndClean: "Revisar e Limpar",
    quickCleanTitle: "Limpeza Rápida",
    addCustomFolder: "Adicionar Pasta",
    rescan: "Reescanear",
    selectSafe: "Selecionar Seguros",
    clear: "Limpar",
    projectsTitle: "Auditor de Projetos e Caches Inativos",
    projectsSubtitle: "Detecta repositórios automaticamente, compara código-fonte com caches reconstruíveis e limpa builds antigos.",
    detectedProjects: "Projetos Detectados",
    rebuildableCaches: "Caches Reconstruíveis",
    staleCaches90d: "Inativos (>90d)",
    selectAllStale: "Marcar Inativos (>90d)",
    cleanSelectedCaches: "Revisar e Limpar Caches",
    explorerTitle: "Explorador, Bloat e Duplicados",
    largestFiles: "Maiores Arquivos",
    devCacheBloat: "Caches Dev e Build",
    exactDuplicates: "Duplicados SHA-256",
    fuzzyDuplicates: "Versões e Cópias",
    trendsTitle: "Tendências e Comparação de Snapshots",
    explainGrowthAi: "Analisar Crescimento IA",
    systemTitle: "Armazenamento do Sistema e RAM",
    exclusionsTitle: "Manter Sempre (Exclusões)",
    historyTitle: "Registro de Limpeza e Desfazer",
    settingsTitle: "Configurações e Dados Locais",
    appearance: "Aparência",
    language: "Idioma",
    collectorTitle: "Coletor de Disco Inteiro e Importação",
  },
} as const;

export type I18nKey = keyof typeof TRANSLATIONS.en;

export function t(lang: AppLanguage, key: I18nKey): string {
  return TRANSLATIONS[lang]?.[key] || TRANSLATIONS.en[key];
}

// ---------------------------------------------------------------------------------------------
// Sentence translation. The full phrase table (about 900 sentences in es, fr, de and pt) lives in
// public/i18n.js, which index.html loads before the app. Write interface text in English inside
// L("...") and add its translations to PHRASES in that file; tests/test_i18n_phrases.py checks
// that every L() phrase is translated and that no visible English is left outside L().
// ---------------------------------------------------------------------------------------------

interface DriveSweepI18nApi {
  phrase: (text: string) => string;
  t: (key: string) => string;
  setLanguage: (lang: string) => string;
  getLanguage: () => string;
}

declare global {
  interface Window {
    DriveSweepI18n?: DriveSweepI18nApi;
  }
}

/** Translate an English sentence into the chosen language; {name} placeholders come from vars. */
export function L(text: string, vars?: Record<string, string | number | null | undefined>): string {
  const i18n = typeof window !== "undefined" ? window.DriveSweepI18n : undefined;
  const out = i18n ? i18n.phrase(text) : text;
  if (!vars) return out;
  // One pass, so a file name that itself contains {size} is shown as it is.
  return out.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key] ?? "") : whole));
}

/** A keyed string from the classic table in public/i18n.js (used for the first-run notice). */
export function tk(key: string, fallback = ""): string {
  const value = typeof window !== "undefined" ? window.DriveSweepI18n?.t(key) : undefined;
  return value && value !== key ? value : fallback;
}

export function setPhraseLanguage(lang: AppLanguage): void {
  window.DriveSweepI18n?.setLanguage(lang);
}

// Messages the Python side returns (errors, statuses, explanations) are English. They are
// translated as results arrive, so every place that shows res.error or res.message shows the
// user's language. scripts/server_messages.py keeps the list of messages complete.
const SERVER_MESSAGE_KEYS = ["error", "message", "reason", "stage", "note", "advice", "title", "verdict_text"];
const SERVER_NESTED_KEYS = ["result", "docker_result", "update", "verdict", "summary"];

export function translateServerResult<T>(value: T, depth = 0): T {
  if (!value || typeof value !== "object" || Array.isArray(value) || depth > 2) return value;
  const obj = value as Record<string, unknown>;
  for (const key of SERVER_MESSAGE_KEYS) {
    if (typeof obj[key] === "string" && obj[key]) obj[key] = L(obj[key] as string);
  }
  for (const key of SERVER_NESTED_KEYS) {
    if (obj[key] && typeof obj[key] === "object") translateServerResult(obj[key], depth + 1);
  }
  return value;
}
