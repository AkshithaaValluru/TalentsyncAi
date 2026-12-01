import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowDownToLine, ArrowLeft, ArrowRight, BarChart3, BriefcaseBusiness, Check, ChevronDown,
  CircleHelp, ClipboardList, Download, FileSearch, FileText, GraduationCap, LayoutDashboard, LockKeyhole,
  LogOut, Menu, Moon, Plus, Search, Settings, ShieldCheck, Sparkles, Sun, Target, Trash2, Upload, UserRound,
  UsersRound, WandSparkles, X, Eye, RefreshCw, AlertCircle, CheckCircle2, FileSpreadsheet, Link2,
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { resumeTemplates, templateCategories, type ResumeTemplate } from './resumeTemplates';

type User = { id: number; name: string; email: string; role: 'candidate' | 'recruiter' };
type Resume = { id: number; name: string; filename: string; text: string; analysis: Analysis | null; score?: number };
type Analysis = {
  score: number;
  components: Record<string, number>;
  weights: Record<string, number>;
  scoreExplanation: string;
  sections: Record<string, boolean>;
  skills: string[];
  strengths: string[];
  weaknesses: string[];
  suggestions: string[];
  metrics: Record<string, number | boolean>;
};
type ExtractionPreview = {
  filename: string;
  fileType: string;
  pageCount: number | null;
  extractionStatus: 'text' | 'ocr';
  qualityWarning: string | null;
  text: string;
};
type Job = { id: number; title: string; company: string; description: string; requiredSkills?: string[] };
type Match = {
  score: number;
  semanticSimilarity: number;
  skillsPresent: string[];
  skillsMissing: string[];
  keywordsToReview: string[];
  explanation: string;
  skillMatchPercent?: number | null;
  baselineScore?: number;
  modelRelevanceScore?: number | null;
  engine?: string;
  relevantEvidence?: string[];
  relevantExperience?: string[];
  relevantProjects?: string[];
  strengths?: string[];
  gaps?: string[];
  recommendations?: string[];
  job?: Job;
};
type Candidate = {
  id: number;
  rank?: number;
  name: string;
  email: string;
  resumeText: string;
  resumeFilename?: string;
  profile?: Record<string, any>;
  score: number | null;
  match: Match | null;
  shortlisted: boolean;
  shortlistSource?: string;
  reviewStatus?: string;
};
type RecruiterStats = { openRoles: number; totalCandidates: number; analyzed: number; shortlisted: number; averageMatch: number; jobs: Job[] };
type Page = 'landing' | 'auth' | 'candidate-workflow' | 'recruiter-workflow' | 'overview' | 'resume' | 'editor' | 'templates' | 'matching' | 'roadmap' | 'screening' | 'bulk-upload' | 'rankings' | 'compare' | 'analytics' | 'settings';

const TOKEN_KEY = 'talentsync-session';
const GUEST_DRAFT_KEY = 'talentsync-guest-resume';
const THEME_KEY = 'talentsync-theme';
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') ?? '';
const apiUrl = (path: string) => `${API_BASE_URL}${path}`;
const templateText = (name: string) => {
  return [
    'YOUR NAME',
    'City, Region  ·  email@example.com  ·  LinkedIn / Portfolio',
    '',
    ...['Professional Summary', 'Experience', 'Projects', 'Skills', 'Education', 'Certifications']
      .map((section) => [section.toUpperCase(), '[Add accurate, specific information here]', ''])
      .flat(),
  ].join('\n');
};

function isGuestResumeDraft(value: unknown): value is {
  name: string;
  text: string;
  templateId: string;
  accent: string;
  font: ResumeTemplate['font'];
  sectionOrder?: string[];
  hiddenSections?: string[];
} {
  if (typeof value !== 'object' || value === null) return false;
  const draft = value as Record<string, unknown>;
  return typeof draft.name === 'string'
    && typeof draft.text === 'string'
    && typeof draft.templateId === 'string'
    && typeof draft.accent === 'string'
    && (draft.font === 'helvetica' || draft.font === 'times' || draft.font === 'courier')
    && (draft.sectionOrder === undefined || (Array.isArray(draft.sectionOrder) && draft.sectionOrder.every((item) => typeof item === 'string')))
    && (draft.hiddenSections === undefined || (Array.isArray(draft.hiddenSections) && draft.hiddenSections.every((item) => typeof item === 'string')));
}

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(apiUrl(url), { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload.detail;
    throw new Error(Array.isArray(detail) ? detail.map((item) => item.msg).join(', ') : detail || 'Something went wrong.');
  }
  return payload as T;
}

function apiWithProgress<T>(
  url: string,
  body: FormData,
  onProgress: (progress: number) => void,
  onUploadComplete: () => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', apiUrl(url));
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) request.setRequestHeader('Authorization', `Bearer ${token}`);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.upload.onload = onUploadComplete;
    request.onerror = () => reject(new Error('Could not reach the TalentSync API. Check the API URL and deployment status.'));
    request.onabort = () => reject(new Error('Upload was cancelled.'));
    request.onload = () => {
      let payload: Record<string, any> = {};
      try {
        payload = JSON.parse(request.responseText) as Record<string, any>;
      } catch {
        reject(new Error('The local screening service returned an unreadable response.'));
        return;
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(payload.detail || 'Resume batch processing failed.'));
        return;
      }
      resolve(payload as T);
    };
    request.send(body);
  });
}

const navCandidate: { id: Page; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'resume', label: 'Resume studio', icon: FileSearch },
  { id: 'templates', label: 'Templates', icon: ClipboardList },
  { id: 'matching', label: 'Job matching', icon: Target },
  { id: 'roadmap', label: 'Skill roadmap', icon: GraduationCap },
];
const navRecruiter: { id: Page; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'screening', label: 'Hiring workspace', icon: UsersRound },
  { id: 'bulk-upload', label: 'Candidates & resumes', icon: Target },
  { id: 'compare', label: 'Compare', icon: Activity },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
];
const sectionColors = ['#6558e8', '#10a887', '#f0a64c', '#5689e8', '#cc6aa9', '#77919c', '#455b70'];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [page, setPage] = useState<Page>('landing');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '', role: 'candidate' as User['role'] });
  const [authError, setAuthError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [activeResumeId, setActiveResumeId] = useState<number | null>(null);
  const [resumeName, setResumeName] = useState('My resume');
  const [resumeText, setResumeText] = useState('');
  const [dashboard, setDashboard] = useState<Record<string, any> | null>(null);
  const [publicJobs, setPublicJobs] = useState<Job[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [match, setMatch] = useState<Match | null>(null);
  const [roadmap, setRoadmap] = useState<{ steps: { skill: string; priority: string; resources: string[]; milestone: string }[] } | null>(null);
  const [recruiterStats, setRecruiterStats] = useState<RecruiterStats | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [activeJobId, setActiveJobId] = useState<number | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [shortlistUpdatingIds, setShortlistUpdatingIds] = useState<number[]>([]);
  const [candidateDeletingIds, setCandidateDeletingIds] = useState<number[]>([]);
  const [compareCandidateIds, setCompareCandidateIds] = useState<number[]>([]);
  const [jobForm, setJobForm] = useState({ title: '', company: '', description: '' });
  const [candidateJobForm, setCandidateJobForm] = useState({ title: '', company: '', description: '' });
  const [shortlistLimit, setShortlistLimit] = useState(10);
  const [uploadSummary, setUploadSummary] = useState('');
  const [uploadIssues, setUploadIssues] = useState<{ row: number; name: string; reason: string }[]>([]);
  const [guestResumeText, setGuestResumeText] = useState('');
  const [guestResumeAnalysis, setGuestResumeAnalysis] = useState<Analysis | null>(null);
  const [guestExtraction, setGuestExtraction] = useState<ExtractionPreview | null>(null);
  const [guestExtractionNeedsReview, setGuestExtractionNeedsReview] = useState(false);
  const [resumeExtraction, setResumeExtraction] = useState<ExtractionPreview | null>(null);
  const [resumeExtractionSavedId, setResumeExtractionSavedId] = useState<number | null>(null);
  const guestExtractionPreviewRef = useRef<HTMLElement | null>(null);
  const [guestMatch, setGuestMatch] = useState<Match | null>(null);
  const [guestJob, setGuestJob] = useState({ title: '', company: '', link: '', description: '', requiredSkills: '', preferredSkills: '' });
  const [guestCandidates, setGuestCandidates] = useState<Candidate[]>([]);
  const [guestJobForm, setGuestJobForm] = useState({ title: '', company: '', description: '', requiredSkills: '', preferredSkills: '' });
  const [guestIssues, setGuestIssues] = useState<{ row: number; name: string; reason: string }[]>([]);
  const [guestSearch, setGuestSearch] = useState('');
  const [guestShortlistLimit, setGuestShortlistLimit] = useState(10);
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateCategory, setTemplateCategory] = useState('All');
  const [templateSort, setTemplateSort] = useState('featured');
  const [previewTemplate, setPreviewTemplate] = useState<ResumeTemplate | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<ResumeTemplate>(resumeTemplates[0]);
  const [designAccent, setDesignAccent] = useState(resumeTemplates[0].accent);
  const [designFont, setDesignFont] = useState<ResumeTemplate['font']>(resumeTemplates[0].font);
  const [canvasZoom, setCanvasZoom] = useState(90);
  const [hiddenSections, setHiddenSections] = useState<string[]>([]);
  const [sectionOrder, setSectionOrder] = useState<string[]>([]);
  const [draggingSection, setDraggingSection] = useState('');
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [printResumeText, setPrintResumeText] = useState('');
  const [rankingFilter, setRankingFilter] = useState<'all' | 'shortlisted'>('all');
  const [rankingSearch, setRankingSearch] = useState('');
  const [rankingStatusFilter, setRankingStatusFilter] = useState('all');
  const [exportAll, setExportAll] = useState(false);
  const activeResume = resumes.find((resume) => resume.id === activeResumeId) ?? null;
  const analysis = activeResume?.analysis ?? null;
  const activeJob = jobs.find((job) => job.id === activeJobId) ?? null;
  const activeJobIdRef = useRef(activeJobId);
  activeJobIdRef.current = activeJobId;
  const shortlistRequests = useRef(new Set<number>());
  const navigation = user?.role === 'recruiter' ? navRecruiter : navCandidate;
  const toggleTheme = () => {
    setTheme((current) => {
      const next = current === 'dark' ? 'light' : 'dark';
      localStorage.setItem(THEME_KEY, next);
      return next;
    });
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const loadWorkspace = useCallback(async (account: User) => {
    setError('');
    if (account.role === 'candidate') {
      const [overview, resumeList, jobList] = await Promise.all([
        api<Record<string, any>>('/api/candidate/dashboard'),
        api<Resume[]>('/api/resumes'),
        api<Job[]>('/api/jobs/public'),
      ]);
      setDashboard(overview);
      setResumes(resumeList);
      setPublicJobs(jobList);
      const nextResume = resumeList[0];
      setActiveResumeId(nextResume?.id ?? null);
      setResumeName(nextResume?.name ?? 'My resume');
      setResumeText(nextResume?.text ?? '');
      setSelectedJobId(jobList[0]?.id ?? null);
    } else {
      const [stats, jobList] = await Promise.all([
        api<RecruiterStats>('/api/recruiter/dashboard'),
        api<Job[]>('/api/jobs'),
      ]);
      setRecruiterStats(stats);
      setJobs(jobList);
      setActiveJobId((current) => jobList.some((job) => job.id === current)
        ? current
        : jobList[0]?.id ?? null);
      setDashboard(null);
    }
  }, []);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    api<User>('/api/auth/me')
      .then(async (account) => {
        setUser(account);
        setPage('overview');
        try {
          await loadWorkspace(account);
        } catch (cause) {
          setError(cause instanceof Error ? `Workspace data could not be loaded: ${cause.message}` : 'Workspace data could not be loaded.');
        }
      })
      .catch((cause: Error) => {
        localStorage.removeItem(TOKEN_KEY);
        setAuthMode('login');
        setAuthError(`Your saved session could not be restored. Please sign in again. ${cause.message}`);
        setPage('auth');
      });
  }, [loadWorkspace]);

  useEffect(() => {
    if (user?.role !== 'recruiter' || !activeJobId) {
      setCandidates([]);
      return;
    }
    let isCurrentRole = true;
    setCandidates([]);
    api<Candidate[]>(`/api/jobs/${activeJobId}/candidates`)
      .then((items) => {
        if (isCurrentRole) setCandidates(items);
      })
      .catch((cause: Error) => {
        if (isCurrentRole) setError(cause.message);
      });
    return () => {
      isCurrentRole = false;
    };
  }, [user, activeJobId]);

  useEffect(() => {
    setCompareCandidateIds([]);
  }, [activeJobId]);

  const runAuth = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthError('');
    setBusy(true);
    try {
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload = authMode === 'register' ? authForm : { email: authForm.email, password: authForm.password };
      const result = await api<{ token: string; user: User }>(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      localStorage.setItem(TOKEN_KEY, result.token);
      setUser(result.user);
      setPage('overview');
      setAuthError('');
      try {
        await loadWorkspace(result.user);
      } catch (cause) {
        setError(cause instanceof Error ? `Signed in, but workspace data could not be loaded: ${cause.message}` : 'Signed in, but workspace data could not be loaded.');
      }
    } catch (cause) {
      setAuthError(cause instanceof Error ? cause.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  const refreshWorkspace = async () => {
    if (user) await loadWorkspace(user);
  };

  const refreshCandidates = async () => {
    if (!activeJobId || user?.role !== 'recruiter') return;
    const jobId = activeJobId;
    const updated = await api<Candidate[]>(`/api/jobs/${jobId}/candidates`);
    if (activeJobId === jobId) setCandidates(updated);
    await refreshWorkspace();
  };

  const uploadResume = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    setResumeExtractionSavedId(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const result = await api<ExtractionPreview>('/api/resumes/upload', { method: 'POST', body });
      setResumeExtraction(result);
      setPage('resume');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Resume upload failed.');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const uploadGuestResume = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const body = new FormData();
      body.append('file', file);
      const result = await api<ExtractionPreview>('/api/workflow/resume/upload', { method: 'POST', body });
      setGuestResumeText(result.text);
      setGuestResumeAnalysis(null);
      setGuestExtraction(result);
      setGuestExtractionNeedsReview(true);
      setGuestMatch(null);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Resume upload failed.');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const continueWithUploadedResume = async () => {
    if (!resumeExtraction || !user) return;
    setBusy(true);
    setError('');
    try {
      const name = resumeExtraction.filename.replace(/\.[^.]+$/, '') || 'Resume';
      const payload = {
        name,
        filename: resumeExtraction.filename,
        text: resumeExtraction.text,
      };
      const result = await api<{ id: number }>(
        resumeExtractionSavedId ? `/api/resumes/${resumeExtractionSavedId}` : '/api/resumes',
        {
          method: resumeExtractionSavedId ? 'PUT' : 'POST',
          body: JSON.stringify(payload),
        },
      );
      setResumeExtractionSavedId(result.id);
      setResumeName(name);
      setResumeText(resumeExtraction.text);
      setActiveResumeId(result.id);
      await refreshWorkspace();
      setResumeExtraction(null);
      setResumeExtractionSavedId(null);
      setPage('resume');
    } catch (cause) {
      setError(cause instanceof Error ? `Resume could not be saved and analyzed: ${cause.message}` : 'Resume could not be saved and analyzed.');
    } finally {
      setBusy(false);
    }
  };

  const revealGuestExtractionPreview = () => {
    const preview = guestExtractionPreviewRef.current;
    if (!preview) return;
    const textDetails = preview.querySelector('details');
    if (textDetails) textDetails.open = true;
    preview.scrollIntoView({ behavior: 'smooth', block: 'center' });
    preview.focus({ preventScroll: true });
  };

  const analyzeGuestMatch = async () => {
    if (!guestResumeText.trim() || guestJob.title.trim().length < 2 || guestJob.description.trim().length < 30) {
      setError('Add resume text, a job title, and a job description of at least 30 characters before analyzing.');
      return;
    }
    if (guestExtractionNeedsReview) {
      setError('Review the extracted text preview and continue before analyzing.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api<Match & { resumeAnalysis: Analysis }>('/api/workflow/match', {
        method: 'POST',
        body: JSON.stringify({
          resume_text: guestResumeText,
          job_title: guestJob.title,
          company: guestJob.company,
          job_link: guestJob.link,
          job_description: guestJob.description,
          required_skills: guestJob.requiredSkills.split(',').map((skill) => skill.trim()).filter(Boolean),
          preferred_skills: guestJob.preferredSkills.split(',').map((skill) => skill.trim()).filter(Boolean),
        }),
      });
      setGuestMatch(result);
      setGuestResumeAnalysis(result.resumeAnalysis);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Resume matching failed.');
    } finally {
      setBusy(false);
    }
  };

  const screenGuestApplicants = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (guestJobForm.title.trim().length < 2 || guestJobForm.description.trim().length < 30) {
      setError('Enter the job title and description before uploading applicant data.');
      event.target.value = '';
      return;
    }
    setBusy(true);
    setError('');
    setGuestIssues([]);
    setUploadSummary('');
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('job_title', guestJobForm.title);
      body.append('company', guestJobForm.company);
      body.append('job_description', guestJobForm.description);
      body.append('required_skills', JSON.stringify(guestJobForm.requiredSkills.split(',').map((skill) => skill.trim()).filter(Boolean)));
      body.append('preferred_skills', JSON.stringify(guestJobForm.preferredSkills.split(',').map((skill) => skill.trim()).filter(Boolean)));
      const result = await api<{
        candidates: (Omit<Candidate, 'match' | 'resumeText' | 'score'> & Match & { rank: number })[];
        validCount: number;
        invalidCount: number;
        invalidRows: { row: number; name: string; reason: string }[];
        engine: string;
      }>('/api/workflow/screen', { method: 'POST', body });
      setGuestCandidates(result.candidates.map((candidate) => ({
        ...candidate,
        resumeText: '',
        score: candidate.score,
        match: {
          score: candidate.score,
          semanticSimilarity: candidate.semanticSimilarity,
          skillsPresent: candidate.skillsPresent,
          skillsMissing: candidate.skillsMissing,
          keywordsToReview: candidate.keywordsToReview,
          explanation: candidate.explanation,
          skillMatchPercent: candidate.skillMatchPercent,
          baselineScore: candidate.baselineScore,
          modelRelevanceScore: candidate.modelRelevanceScore,
          engine: candidate.engine,
          relevantEvidence: candidate.relevantEvidence,
          relevantExperience: candidate.relevantExperience,
          relevantProjects: candidate.relevantProjects,
          strengths: candidate.strengths,
          gaps: candidate.gaps,
          recommendations: candidate.recommendations,
        },
        shortlisted: candidate.rank <= guestShortlistLimit,
        shortlistSource: candidate.rank <= guestShortlistLimit ? 'ai' : '',
        reviewStatus: candidate.rank <= guestShortlistLimit ? 'AI shortlisted' : 'Analyzed',
      })));
      setGuestIssues(result.invalidRows);
      setUploadSummary(`${result.validCount} applicants screened; ${result.invalidCount} rows need attention · ${result.engine}`);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Applicant screening failed.');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const exportGuestApplicants = (onlyShortlisted: boolean) => {
    const rowsToExport = guestCandidates.filter((candidate) => !onlyShortlisted || candidate.shortlisted);
    const rows = [['Rank', 'Name', 'Email', 'Match signal', 'Skill overlap', 'Skills found', 'Skills not found', 'Evidence']];
    rowsToExport.forEach((candidate) => rows.push([
      String(guestCandidates.indexOf(candidate) + 1),
      candidate.name,
      candidate.email,
      String(candidate.score ?? ''),
      String(candidate.match?.skillMatchPercent ?? ''),
      candidate.match?.skillsPresent.join('; ') ?? '',
      candidate.match?.skillsMissing.join('; ') ?? '',
      candidate.match?.relevantEvidence?.join(' | ') ?? '',
    ]));
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = onlyShortlisted ? 'talentsync-shortlisted-applicants.csv' : 'talentsync-screening-results.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const exportGuestIssues = () => {
    const rows = [['CSV row', 'Candidate', 'Issue'], ...guestIssues.map((issue) => [String(issue.row), issue.name, issue.reason])];
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'talentsync-screening-issues.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const saveResume = async () => {
    if (!resumeText.trim()) {
      setError('This document appears to be empty. Add resume text before saving.');
      return;
    }
    if (!user) {
      try {
        localStorage.setItem(GUEST_DRAFT_KEY, JSON.stringify({
          name: resumeName,
          text: resumeText,
          templateId: selectedTemplate.id,
          accent: designAccent,
          font: designFont,
          sectionOrder: resumeSections.map((section) => section.title),
          hiddenSections,
          savedAt: new Date().toISOString(),
        }));
        setError('');
        setUploadSummary('Draft saved locally in this browser.');
      } catch (cause) {
        setError(cause instanceof Error ? `Draft could not be saved in this browser: ${cause.message}` : 'Draft could not be saved in this browser.');
      }
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = { name: resumeName, filename: `${resumeName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`, text: resumeText };
      if (activeResumeId) {
        await api(`/api/resumes/${activeResumeId}`, { method: 'PUT', body: JSON.stringify(data) });
      } else {
        const result = await api<{ id: number }>('/api/resumes', { method: 'POST', body: JSON.stringify(data) });
        setActiveResumeId(result.id);
      }
      await refreshWorkspace();
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Resume could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const deleteSavedResume = async (resume: Resume) => {
    if (!window.confirm(`Delete "${resume.name}" permanently? This also removes its saved analysis history.`)) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/resumes/${resume.id}`, { method: 'DELETE' });
      await refreshWorkspace();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Saved resume could not be deleted.');
    } finally {
      setBusy(false);
    }
  };

  const deleteSavedMatch = async (analysisId: number) => {
    if (!window.confirm('Delete this saved job-match result? This cannot be undone.')) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/analyses/${analysisId}`, { method: 'DELETE' });
      await refreshWorkspace();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Saved match could not be deleted.');
    } finally {
      setBusy(false);
    }
  };

  const deleteSavedJob = async (job: Job) => {
    if (!window.confirm(`Delete "${job.title}" and all candidate records saved under this role? This cannot be undone.`)) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/jobs/${job.id}`, { method: 'DELETE' });
      setCompareCandidateIds([]);
      await refreshWorkspace();
      setCandidates([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Saved role could not be deleted.');
    } finally {
      setBusy(false);
    }
  };

  const applyTemplate = (name: string) => {
    const template = resumeTemplates.find((item) => item.name === name) ?? resumeTemplates[0];
    setSelectedTemplate(template);
    setDesignAccent(template.accent);
    setDesignFont(template.font);
    setHiddenSections([]);
    setResumeName(name);
    setResumeText(templateText(name));
    setActiveResumeId(null);
    setUndoStack([]);
    setRedoStack([]);
    setPage('editor');
    setError('');
  };

  const updateResumeText = (nextText: string) => {
    if (nextText === resumeText) return;
    setUndoStack((history) => [...history.slice(-39), resumeText]);
    setRedoStack([]);
    setResumeText(nextText);
    setUploadSummary('');
  };

  const undoResumeEdit = () => {
    const previous = undoStack.at(-1);
    if (previous === undefined) return;
    setRedoStack((history) => [resumeText, ...history]);
    setUndoStack((history) => history.slice(0, -1));
    setResumeText(previous);
  };

  const redoResumeEdit = () => {
    const next = redoStack[0];
    if (next === undefined) return;
    setUndoStack((history) => [...history, resumeText]);
    setRedoStack((history) => history.slice(1));
    setResumeText(next);
  };

  const parsedResume = useMemo(() => {
    const lines = resumeText.split(/\r?\n/);
    const header: string[] = [];
    let firstSectionLine = 0;
    for (let index = 0; index < lines.length && header.length < 2; index += 1) {
      if (lines[index].trim()) {
        header.push(lines[index]);
        firstSectionLine = index + 1;
      }
    }
    const sections: { title: string; body: string[] }[] = [];
    const sectionNames = /^(professional summary|summary|profile|objective|technical skills|skills|core skills|experience|professional experience|work experience|education|projects|selected projects|certifications|achievements|languages|volunteer experience|publications|awards|leadership|custom section)$/i;
    for (const line of lines.slice(firstSectionLine)) {
      const cleaned = line.trim();
      const titleLike = cleaned.length > 1 && cleaned.length < 45
        && (sectionNames.test(cleaned) || (cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned)));
      if (titleLike) {
        sections.push({ title: cleaned, body: [] });
      } else if (sections.length) {
        sections[sections.length - 1].body.push(line);
      } else if (cleaned) {
        sections.push({ title: 'PROFILE', body: [line] });
      }
    }
    return { header, sections };
  }, [resumeText]);
  const resumeSections = useMemo(() => {
    const byName = new Map(parsedResume.sections.map((section) => [section.title, section]));
    const ordered = sectionOrder.map((title) => byName.get(title)).filter((section): section is { title: string; body: string[] } => Boolean(section));
    const seen = new Set(ordered.map((section) => section.title));
    return [...ordered, ...parsedResume.sections.filter((section) => !seen.has(section.title))];
  }, [parsedResume, sectionOrder]);

  useEffect(() => {
    setSectionOrder((current) => {
      const valid = current.filter((title) => parsedResume.sections.some((section) => section.title === title));
      const known = new Set(valid);
      return [...valid, ...parsedResume.sections.map((section) => section.title).filter((title) => !known.has(title))];
    });
  }, [parsedResume.sections]);

  const updateHeaderLine = (index: number, value: string) => {
    const nextHeader = [...parsedResume.header];
    nextHeader[index] = value;
    updateResumeText([...nextHeader, '', ...resumeSections.flatMap((section) => [section.title, ...section.body, ''])].join('\n'));
  };

  const updateSectionBody = (title: string, value: string) => {
    const nextSections = resumeSections.map((section) => section.title === title
      ? { ...section, body: value.split(/\r?\n/) }
      : section);
    updateResumeText([...parsedResume.header, '', ...nextSections.flatMap((section) => [section.title, ...section.body, ''])].join('\n'));
  };

  const removeResumeSection = (title: string) => {
    const remaining = resumeSections.filter((section) => section.title !== title);
    setSectionOrder(remaining.map((section) => section.title));
    setHiddenSections((items) => items.filter((item) => item !== title));
    updateResumeText([...parsedResume.header, '', ...remaining.flatMap((section) => [section.title, ...section.body, ''])].join('\n'));
  };

  const addResumeSection = () => {
    const title = `CUSTOM SECTION ${resumeSections.length + 1}`;
    setSectionOrder((order) => [...order, title]);
    updateResumeText([...parsedResume.header, '', ...resumeSections.flatMap((section) => [section.title, ...section.body, '']), title, '[Add your information here]'].join('\n'));
  };

  const moveResumeSection = (title: string, direction: -1 | 1) => {
    const currentIndex = resumeSections.findIndex((section) => section.title === title);
    const nextIndex = currentIndex + direction;
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= resumeSections.length) return;
    const nextOrder = resumeSections.map((section) => section.title);
    [nextOrder[currentIndex], nextOrder[nextIndex]] = [nextOrder[nextIndex], nextOrder[currentIndex]];
    setSectionOrder(nextOrder);
  };

  const downloadResume = async () => {
    const { jsPDF } = await import('jspdf');
    const document = new jsPDF();
    const pageWidth = document.internal.pageSize.getWidth();
    const pageHeight = document.internal.pageSize.getHeight();
    const margin = 17;
    const contentWidth = pageWidth - margin * 2;
    const orderedSections = [...resumeSections];
    const fontFace = designFont;
    const drawLine = (line: string, size: number, bold: boolean, color: string) => {
      const [red, green, blue] = color.match(/[a-f\d]{2}/gi)?.map((part) => parseInt(part, 16)) ?? [40, 45, 60];
      document.setTextColor(red, green, blue);
      document.setFont(fontFace, bold ? 'bold' : 'normal');
      document.setFontSize(size);
      const wrapped = document.splitTextToSize(line, contentWidth);
      for (const textLine of wrapped) {
        if (y > pageHeight - margin) {
          document.addPage();
          y = margin;
        }
        document.text(textLine, margin, y);
        y += size * 0.42 + 1.8;
      }
    };
    let y = margin + 2;
    const firstLine = resumeText.split(/\r?\n/).find((line) => line.trim())?.trim() || resumeName;
    drawLine(firstLine, 20, true, designAccent);
    y += 3;
    for (const section of orderedSections) {
      if (hiddenSections.some((hidden) => hidden.toLowerCase() === section.title.toLowerCase())) continue;
      y += 3;
      drawLine(section.title, 11, true, designAccent);
      document.setDrawColor(...(designAccent.match(/[a-f\d]{2}/gi)?.map((part) => parseInt(part, 16)) ?? [90, 80, 200]) as [number, number, number]);
      document.setLineWidth(.25);
      document.line(margin, y - 2, pageWidth - margin, y - 2);
      for (const line of section.body) drawLine(line, 9.5, false, '#354052');
      y += 2;
    }
    document.setProperties({ title: `${resumeName} · TalentSync AI`, subject: 'Candidate-edited resume document' });
    document.save(`${resumeName || 'talentsync-resume'}.pdf`);
  };

  const startCandidateFlow = () => {
    setPage('candidate-workflow');
    setGuestMatch(null);
    setGuestResumeAnalysis(null);
    setGuestResumeText('');
    setGuestExtraction(null);
    setGuestExtractionNeedsReview(false);
    setError('');
  };

  const openGuestTemplates = () => {
    if (!resumeText.trim()) {
      try {
        const saved = localStorage.getItem(GUEST_DRAFT_KEY);
        if (saved) {
          const draft: unknown = JSON.parse(saved);
          if (!isGuestResumeDraft(draft)) throw new Error('The saved browser draft has an invalid format.');
          const template = resumeTemplates.find((item) => item.id === draft.templateId);
          if (!template) throw new Error('The saved browser draft references an unavailable template.');
          setResumeName(draft.name);
          setResumeText(draft.text);
          setSelectedTemplate(template);
          setDesignAccent(draft.accent);
          setDesignFont(draft.font);
          setSectionOrder(draft.sectionOrder ?? []);
          setHiddenSections(draft.hiddenSections ?? []);
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'The saved browser draft could not be loaded.');
        return;
      }
    }
    setPage('templates');
    setError('');
  };

  const startRecruiterFlow = () => {
    setPage('recruiter-workflow');
    setGuestCandidates([]);
    setGuestIssues([]);
    setUploadSummary('');
    setError('');
  };

  const filteredTemplates = useMemo(() => {
    const query = templateSearch.trim().toLowerCase();
    const matched = resumeTemplates.filter((template) =>
      (templateCategory === 'All' || template.category === templateCategory)
      && (!query || `${template.name} ${template.category} ${template.description} ${template.layout}`.toLowerCase().includes(query)),
    );
    if (templateSort === 'name') return matched.sort((a, b) => a.name.localeCompare(b.name));
    if (templateSort === 'ats') return matched.sort((a, b) => (a.ats === 'High' ? -1 : 0) - (b.ats === 'High' ? -1 : 0));
    return matched;
  }, [templateCategory, templateSearch, templateSort]);

  const visibleGuestCandidates = useMemo(() => {
    const query = guestSearch.trim().toLowerCase();
    const filtered = guestCandidates.filter((candidate) =>
      (rankingFilter === 'all' || candidate.shortlisted)
      && (!query || `${candidate.name} ${candidate.email} ${candidate.match?.skillsPresent.join(' ') ?? ''}`.toLowerCase().includes(query)),
    );
    return filtered.slice(0, guestShortlistLimit);
  }, [guestCandidates, guestSearch, guestShortlistLimit, rankingFilter]);

  const editTemplate = (template: ResumeTemplate) => {
    if (!resumeText.trim()) applyTemplate(template.name);
    else {
      setSelectedTemplate(template);
      setDesignAccent(template.accent);
      setDesignFont(template.font);
      setPage('editor');
    }
  };

  const setPrintLayout = (text: string) => {
    setPrintResumeText(text);
  };

  const guestHeader = (
    <header className="guest-header">
      <button className="guest-brand" onClick={() => setPage('landing')}><LogoMark /><span>TalentSync <b>AI</b></span></button>
      <ThemeToggle theme={theme} onToggle={toggleTheme} />
      <button className="button button-secondary compact" onClick={() => { setAuthMode('login'); setPage('auth'); }}>Sign in</button>
    </header>
  );

  if (!user && page === 'landing') {
    return (
      <div className="landing-shell">
        {guestHeader}
        <main className="landing-main">
          <section className="landing-hero">
            <div className="eyebrow"><Sparkles size={14} /> LOCAL MACHINE LEARNING · PRIVATE BY DESIGN</div>
            <h1>Where Talent Meets<br /><span>Opportunity.</span></h1>
            <div className="landing-actions">
              <button className="button button-primary" onClick={startCandidateFlow}><UserRound size={17} /> Analyze My Resume <ArrowRight size={16} /></button>
              <button className="button button-secondary" onClick={startRecruiterFlow}><UsersRound size={17} /> Screen Applicants <ArrowRight size={16} /></button>
              <button className="button button-quiet" onClick={openGuestTemplates}><FileText size={16} /> Browse resume templates</button>
            </div>
            <div className="landing-proof"><span><ShieldCheck size={15} /> Documents stay local</span><span><Activity size={15} /> Explainable text matching</span><span><Check size={15} /> Human-led decisions</span></div>
          </section>
          <section className="landing-workflows">
            <article className="workflow-tile candidate-tile"><div className="workflow-art candidate-art"><div className="art-page"><i /><i /><i /><i /><i /><i /></div><div className="art-score"><FileText size={18} /><span>LOCAL</span></div></div><div className="workflow-copy"><span className="eyebrow">FOR CANDIDATES</span><h2>Make your experience easier to see.</h2><p>Review your resume, find role-specific gaps and choose a polished template—without making up a single claim.</p><button className="text-button" onClick={startCandidateFlow}>Start without an account <ArrowRight size={14} /></button></div></article>
            <article className="workflow-tile recruiter-tile"><div className="workflow-art recruiter-art"><div className="art-table"><b /><b /><b /><b /><b /><b /><b /><b /></div><div className="art-rank"><strong>CSV</strong><span>Skill evidence</span><i /></div></div><div className="workflow-copy"><span className="eyebrow">FOR RECRUITERS</span><h2>Screen applicant data you already have.</h2><p>Set role criteria, import your CSV and review a transparent ranking. Applicant accounts are not required.</p><button className="text-button" onClick={startRecruiterFlow}>Screen a CSV locally <ArrowRight size={14} /></button></div></article>
          </section>
          <p className="landing-footnote">Match scores show text similarity and skill evidence—not a hiring probability or a candidate’s potential.</p>
        </main>
      </div>
    );
  }

  if (!user && page === 'candidate-workflow') {
    return (
      <div className="guest-shell">{guestHeader}<main className="guest-main">
        <button className="back-link" onClick={() => { setPage('landing'); setError(''); }}><ArrowLeft size={15} /> All workflows</button>
        <div className="guest-heading"><span className="eyebrow">CANDIDATE WORKFLOW · NO ACCOUNT NEEDED</span><h1>See your resume through a role’s lens.</h1><p>Upload or paste your resume, add a real job description and get a locally computed comparison.</p></div>
        {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
        <div className="guest-form-grid">
          <section className="panel guest-panel"><div className="panel-head"><div><h2>01 · Your resume</h2><p>PDF, DOCX, TXT or Markdown · up to 8 MB</p></div><FileText size={18} /></div><label className="upload-zone"><input hidden type="file" accept=".pdf,.docx,.txt,.md" onChange={uploadGuestResume} /><div className="upload-icon"><Upload size={19} /></div><strong>{busy ? 'Reading document…' : 'Upload a resume'}</strong><span>Text extraction runs locally</span></label>{guestExtraction && <ExtractionPreviewCard preview={guestExtraction} previewRef={guestExtractionPreviewRef} actionLabel="I reviewed it — continue" onContinue={() => { setGuestExtractionNeedsReview(false); setError(''); }} disabled={!guestResumeText.trim()} /> }<div className="guest-divider"><span>or paste your text</span></div><textarea className="resume-editor guest-resume-input" placeholder="Paste resume text here. The analysis uses only what you provide." value={guestResumeText} onChange={(event) => { setGuestResumeText(event.target.value); setGuestResumeAnalysis(null); setGuestMatch(null); setGuestExtraction(null); setGuestExtractionNeedsReview(false); }} />{guestResumeAnalysis && <div className="success-note"><Check size={15} /> Text extracted · {guestResumeAnalysis.metrics.wordCount} words · profile readiness {guestResumeAnalysis.score}/100</div>}</section>
          <section className="panel guest-panel"><div className="panel-head"><div><h2>02 · The opportunity</h2><p>Use the role’s actual description for meaningful results.</p></div><BriefcaseBusiness size={18} /></div><label className="field-label">Job title<input placeholder="e.g. Data analyst" value={guestJob.title} onChange={(event) => setGuestJob({ ...guestJob, title: event.target.value })} /></label><label className="field-label">Company<input placeholder="Optional" value={guestJob.company} onChange={(event) => setGuestJob({ ...guestJob, company: event.target.value })} /></label><label className="field-label">Job link<input type="url" placeholder="Optional job URL" value={guestJob.link} onChange={(event) => setGuestJob({ ...guestJob, link: event.target.value })} /></label><label className="field-label">Job description<textarea className="job-description-input" placeholder="Paste role responsibilities and qualifications…" value={guestJob.description} onChange={(event) => setGuestJob({ ...guestJob, description: event.target.value })} /></label><label className="field-label">Required skills <span className="muted small">Comma-separated, optional</span><input placeholder="Python, SQL, data analysis" value={guestJob.requiredSkills} onChange={(event) => setGuestJob({ ...guestJob, requiredSkills: event.target.value })} /></label><label className="field-label">Preferred skills <span className="muted small">Comma-separated, optional</span><input placeholder="Tableau, AWS" value={guestJob.preferredSkills} onChange={(event) => setGuestJob({ ...guestJob, preferredSkills: event.target.value })} /></label><button className={`button ${guestExtractionNeedsReview ? 'button-secondary' : 'button-primary'} full-width`} disabled={busy || !guestResumeText.trim()} onClick={guestExtractionNeedsReview ? revealGuestExtractionPreview : analyzeGuestMatch}><Sparkles size={16} /> {guestExtractionNeedsReview ? 'Review extracted text to continue' : busy ? 'Analyzing locally…' : 'Analyze my match'}</button></section>
        </div>
        {guestMatch && <section className="panel guest-result"><div className="guest-result-header"><div><span className="eyebrow">LOCAL MATCH ANALYSIS · {guestMatch.engine}</span><h2>{guestMatch.job?.title}{guestMatch.job?.company ? ` at ${guestMatch.job.company}` : ''}</h2><p>{guestMatch.explanation}</p></div><div className="guest-score-ring" style={{ '--score': `${guestMatch.score * 3.6}deg` } as React.CSSProperties}><span>{guestMatch.score}<small>%</small></span></div></div><div className="metric-grid guest-match-metrics"><Metric label="Skills detected" value={`${guestMatch.skillMatchPercent ?? 0}%`} icon={WandSparkles} tone="green" note={`${guestMatch.skillsPresent.length} matching skills`} /><Metric label="Text similarity" value={`${guestMatch.semanticSimilarity}%`} icon={FileSearch} tone="violet" note="TF-IDF cosine similarity" /><Metric label="Resume readiness" value={guestResumeAnalysis?.score ?? '—'} unit="/100" icon={FileText} tone="blue" note="Writing rubric, not ATS prediction" /><Metric label="Skills to review" value={guestMatch.skillsMissing.length} icon={Target} tone="amber" note="Not detected in submitted text" /></div><div className="content-grid two guest-result-grid"><div className="panel"><h3 className="panel-title">Skill alignment</h3><div className="chart-box"><ResponsiveContainer width="100%" height="100%"><BarChart data={[{ name: 'Required skill coverage', score: guestMatch.skillMatchPercent ?? 0 }, { name: 'Text similarity', score: guestMatch.semanticSimilarity }]} layout="vertical" margin={{ left: 10, right: 12 }}><CartesianGrid stroke="#eef0f5" horizontal={false} /><XAxis type="number" domain={[0, 100]} /><YAxis type="category" dataKey="name" width={145} tick={{ fontSize: 10 }} /><Tooltip /><Bar dataKey="score" fill="#6558e8" radius={[0, 5, 5, 0]} /></BarChart></ResponsiveContainer></div><SkillGroup title="Skills found in the resume" items={guestMatch.skillsPresent} tone="good" /><SkillGroup title="Job skills not found in the resume" items={guestMatch.skillsMissing} tone="missing" /><SkillGroup title="Role terms to review" items={guestMatch.keywordsToReview} tone="neutral" /></div><div className="panel"><FeedbackList title="Evidence in your text" items={guestMatch.relevantEvidence ?? []} tone="positive" /><FeedbackList title="Relevant experience signals" items={guestMatch.relevantExperience ?? []} tone="neutral" /><FeedbackList title="Relevant project signals" items={guestMatch.relevantProjects ?? []} tone="neutral" /><FeedbackList title="Practical improvements" items={guestMatch.recommendations ?? []} tone="caution" /><p className="method-note">A missing term only means the text matcher didn’t detect it. This result is not a hiring decision or probability.</p></div></div><button className="button button-secondary" onClick={() => { setResumeName('My resume'); setResumeText(guestResumeText); setSelectedTemplate(resumeTemplates[0]); setPage('templates'); }}>Open resume design studio <ArrowRight size={15} /></button></section>}
      </main></div>
    );
  }

  if (!user && page === 'recruiter-workflow') {
    const shortlisted = guestCandidates.filter((candidate) => candidate.shortlisted);
    return (
      <div className="guest-shell">{guestHeader}<main className="guest-main">
        <button className="back-link" onClick={() => { setPage('landing'); setError(''); }}><ArrowLeft size={15} /> All workflows</button>
        <div className="guest-heading"><span className="eyebrow">RECRUITER WORKFLOW · APPLICANT ACCOUNTS NOT REQUIRED</span><h1>Rank evidence, not people’s identities.</h1><p>Describe the role and screen the applicant CSV you already have. Analysis is temporary unless you save to a recruiter account.</p></div>
        {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
        <div className="content-grid two">
          <section className="panel guest-panel"><div className="panel-head"><div><h2>01 · Define the role</h2><p>Role requirements drive text comparison.</p></div><BriefcaseBusiness size={18} /></div><label className="field-label">Job title<input placeholder="e.g. Frontend engineer" value={guestJobForm.title} onChange={(event) => setGuestJobForm({ ...guestJobForm, title: event.target.value })} /></label><label className="field-label">Company / department<input placeholder="Optional" value={guestJobForm.company} onChange={(event) => setGuestJobForm({ ...guestJobForm, company: event.target.value })} /></label><label className="field-label">Job description<textarea className="job-description-input" placeholder="Paste role responsibilities and qualifications…" value={guestJobForm.description} onChange={(event) => setGuestJobForm({ ...guestJobForm, description: event.target.value })} /></label><label className="field-label">Required skills <span className="muted small">Comma-separated, optional</span><input placeholder="React, TypeScript, accessibility" value={guestJobForm.requiredSkills} onChange={(event) => setGuestJobForm({ ...guestJobForm, requiredSkills: event.target.value })} /></label><label className="field-label">Preferred skills <span className="muted small">Comma-separated, optional</span><input placeholder="Testing, CI/CD" value={guestJobForm.preferredSkills} onChange={(event) => setGuestJobForm({ ...guestJobForm, preferredSkills: event.target.value })} /></label></section>
          <section className="panel guest-panel"><div className="panel-head"><div><h2>02 · Upload applicant CSV</h2><p>Resume text is preferred; skill, project and experience fields can be combined.</p></div><UsersRound size={18} /></div><label className="csv-schema">Suggested headings: <code>name</code>, <code>email</code>, <code>resume_text</code> (or <code>skills</code>, <code>experience</code>, <code>projects</code>).</label><label className={`upload-zone guest-csv-upload ${busy ? 'disabled' : ''}`}><input hidden type="file" accept=".csv,text/csv" disabled={busy} onChange={screenGuestApplicants} /><div className="upload-icon"><Upload size={19} /></div><strong>{busy ? 'Screening batch locally…' : 'Choose applicant CSV'}</strong><span>Invalid rows are isolated and can be downloaded as a report</span></label>{uploadSummary && <div className="success-note"><Check size={15} /> {uploadSummary}</div>}{guestIssues.length > 0 && <button className="button button-secondary compact" onClick={exportGuestIssues}><Download size={14} /> Download invalid row report</button>}<div className="privacy-note"><ShieldCheck size={18} /><div><strong>Human review required</strong><p>Scores use role text and job-related skill evidence. They are not validated hiring predictions and never automatically reject applicants.</p></div></div></section>
        </div>
        {guestCandidates.length > 0 && <section className="panel guest-results">
          <div className="panel-head guest-ranking-head">
            <div><span className="eyebrow">RESULTS · {guestCandidates.length} VALID APPLICANTS</span><h2>Candidate evidence ranking</h2><p>Sort order uses the local relevance signal. Review evidence before making decisions.</p></div>
            <div className="button-row"><label className="field-inline">Show top<select value={guestShortlistLimit} onChange={(event) => setGuestShortlistLimit(Number(event.target.value))}>{[5, 10, 20, 25, 50, 100].map((limit) => <option key={limit}>{limit}</option>)}</select></label><button className="button button-secondary compact" onClick={() => exportGuestApplicants(false)}><Download size={14} /> Export all</button><button className="button button-primary compact" onClick={() => exportGuestApplicants(true)}><Check size={14} /> Export shortlist ({shortlisted.length})</button></div>
          </div>
          <div className="guest-table-tools"><label className="search-field"><Search size={15} /><input placeholder="Search applicants or skills…" value={guestSearch} onChange={(event) => setGuestSearch(event.target.value)} /></label><select className="job-select" value={rankingFilter} onChange={(event) => setRankingFilter(event.target.value as 'all' | 'shortlisted')}><option value="all">All applicants</option><option value="shortlisted">Shortlisted</option></select></div>
          <div className="table-scroll"><table><thead><tr><th>Rank</th><th>Applicant</th><th>Match</th><th>Skill coverage</th><th>Skills found</th><th>Skills missing</th><th>Review status</th><th>Shortlist</th></tr></thead><tbody>
            {visibleGuestCandidates.map((candidate) => {
              const skillsFound = candidate.match?.skillsPresent ?? [];
              const skillsMissing = candidate.match?.skillsMissing ?? [];
              const coverage = candidate.match?.skillMatchPercent;
              return <tr key={candidate.id}>
                <td><span className="rank-number">{guestCandidates.indexOf(candidate) + 1}</span></td>
                <td><div className="candidate-cell"><div><strong>{candidate.name}</strong><small>{candidate.email || 'Email not provided'}</small></div></div></td>
                <td><ScorePill score={candidate.score ?? 0} /></td>
                <td>{coverage === null || coverage === undefined ? <span className="muted">Not listed</span> : `${coverage}%`}</td>
                <td><div className="cell-tags">{skillsFound.length ? skillsFound.slice(0, 4).map((skill) => <span key={skill}>{skill}</span>) : <span className="muted">None detected</span>}</div></td>
                <td><div className="cell-tags missing-tags">{skillsMissing.length ? skillsMissing.slice(0, 4).map((skill) => <span key={skill}>{skill}</span>) : <span className="muted">None listed</span>}</div></td>
                <td><span className={`review-badge ${(candidate.reviewStatus ?? 'Analyzed').toLowerCase().replaceAll(' ', '-')}`}>{candidate.reviewStatus ?? 'Analyzed'}</span></td>
                <td><button className={`button compact ${candidate.shortlisted ? 'button-primary' : 'button-secondary'}`} onClick={() => setGuestCandidates((list) => list.map((item) => item.id === candidate.id ? {
                  ...item,
                  shortlisted: !item.shortlisted,
                  shortlistSource: item.shortlisted ? '' : 'manual',
                  reviewStatus: item.shortlisted ? 'Reviewed' : 'Manually shortlisted',
                } : item))}>{candidate.shortlisted ? <Check size={13} /> : <Plus size={13} />}{candidate.shortlisted ? 'Shortlisted' : 'Add to review'}</button></td>
              </tr>;
            })}
          </tbody></table></div>
          <p className="table-footnote">The shortlist is a human review queue, not a hiring decision. Display limit does not discard other applicants.</p>
        </section>}
      </main></div>
    );
  }


  const analyzeCandidateRole = async (): Promise<Match | null> => {
    if (!user || user.role !== 'candidate') return null;
    if (!resumeText.trim() || candidateJobForm.title.trim().length < 2 || candidateJobForm.description.trim().length < 30) {
      setError('Add resume text, a target job title, and a job description of at least 30 characters before analyzing.');
      return null;
    }

    setBusy(true);
    setError('');
    try {
      const resumePayload = {
        name: resumeName,
        filename: activeResume?.filename || `${resumeName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`,
        text: resumeText,
      };
      const savedResume = activeResumeId
        ? await api<{ id: number }>(`/api/resumes/${activeResumeId}`, { method: 'PUT', body: JSON.stringify(resumePayload) })
        : await api<{ id: number }>('/api/resumes', { method: 'POST', body: JSON.stringify(resumePayload) });
      setActiveResumeId(savedResume.id);

      const result = await api<Match>('/api/match/custom', {
        method: 'POST',
        body: JSON.stringify({
          resume_id: savedResume.id,
          job_title: candidateJobForm.title.trim(),
          company: candidateJobForm.company.trim(),
          job_description: candidateJobForm.description.trim(),
        }),
      });
      setMatch(result);
      setRoadmap(null);
      await refreshWorkspace();
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The role comparison could not be completed.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const analyzeMatch = async () => {
    if (!activeResumeId || !selectedJobId) {
      setError('Save a resume and select a job to run a match.');
      return;
    }
    setBusy(true);
    try {
      const result = await api<Match>('/api/match', {
        method: 'POST',
        body: JSON.stringify({ resume_id: activeResumeId, job_id: selectedJobId }),
      });
      setMatch(result);
      await refreshWorkspace();
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Matching failed.');
    } finally {
      setBusy(false);
    }
  };

  const createJob = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await api<Job>('/api/jobs', { method: 'POST', body: JSON.stringify(jobForm) });
      setJobForm({ title: '', company: '', description: '' });
      const updated = await api<Job[]>('/api/jobs');
      setJobs(updated);
      setActiveJobId(created.id);
      await refreshWorkspace();
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The role could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const uploadCandidates = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !activeJobId) return;
    setBusy(true);
    setUploadSummary('');
    try {
      const body = new FormData();
      body.append('file', file);
      const result = await api<{ validCount: number; invalidCount: number; invalidRows: { row: number; name: string; reason: string }[] }>(
        `/api/jobs/${activeJobId}/candidates/upload`,
        { method: 'POST', body },
      );
      setUploadSummary(`${result.validCount} records imported; ${result.invalidCount} rows need attention.`);
      setUploadIssues(result.invalidRows);
      await refreshCandidates();
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'CSV upload failed.');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const loadRankings = async () => {
    if (!activeJobId) return;
    const jobId = activeJobId;
    await api<{ candidates: Candidate[] }>(`/api/jobs/${jobId}/screen`, { method: 'POST' });
    if (activeJobIdRef.current !== jobId) return;
    await refreshCandidates();
  };

  const toggleShortlist = async (candidate: Candidate) => {
    if (shortlistRequests.current.has(candidate.id)) return;
    shortlistRequests.current.add(candidate.id);
    setShortlistUpdatingIds((ids) => [...ids, candidate.id]);
    try {
      await api(`/api/candidates/${candidate.id}/shortlist`, {
        method: 'PATCH',
        body: JSON.stringify({ shortlisted: !candidate.shortlisted }),
      });
      setCandidates((items) => items.map((item) => item.id === candidate.id
        ? { ...item, shortlisted: !item.shortlisted, reviewStatus: candidate.shortlisted ? 'Reviewed' : 'Manually shortlisted' }
        : item));
      try {
        const stats = await api<RecruiterStats>('/api/recruiter/dashboard');
        setRecruiterStats(stats);
      } catch (cause) {
        setError(cause instanceof Error
          ? `Shortlist updated, but dashboard counts could not refresh: ${cause.message}`
          : 'Shortlist updated, but dashboard counts could not refresh.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Shortlist update failed.');
    } finally {
      shortlistRequests.current.delete(candidate.id);
      setShortlistUpdatingIds((ids) => ids.filter((id) => id !== candidate.id));
    }
  };

  const deleteRecruiterCandidate = async (candidate: Candidate) => {
    if (!window.confirm(`Delete ${candidate.name || 'this candidate'} and their saved resume from this role? This cannot be undone.`)) return;
    if (candidateDeletingIds.includes(candidate.id)) return;
    setCandidateDeletingIds((ids) => [...ids, candidate.id]);
    try {
      await api(`/api/candidates/${candidate.id}`, { method: 'DELETE' });
      setCandidates((items) => items.filter((item) => item.id !== candidate.id));
      setCompareCandidateIds((ids) => ids.filter((id) => id !== candidate.id));
      try {
        setRecruiterStats(await api<RecruiterStats>('/api/recruiter/dashboard'));
      } catch (cause) {
        setError(cause instanceof Error
          ? `Candidate deleted, but dashboard counts could not refresh: ${cause.message}`
          : 'Candidate deleted, but dashboard counts could not refresh.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Candidate could not be deleted.');
    } finally {
      setCandidateDeletingIds((ids) => ids.filter((id) => id !== candidate.id));
    }
  };

  const createRoadmap = async (skills: string[] = match?.skillsMissing ?? []) => {
    if (!skills.length) {
      setRoadmap({ steps: [] });
      setError('');
      return;
    }
    setBusy(true);
    try {
      setRoadmap(await api(`/api/roadmap?skills=${encodeURIComponent(skills.join(','))}`));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the roadmap.');
    } finally {
      setBusy(false);
    }
  };

  const generateTargetRoadmap = async () => {
    const result = await analyzeCandidateRole();
    if (result) {
      await createRoadmap(result.skillsMissing);
    }
  };

  const logout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // Local logout still clears a potentially expired session.
    }
    localStorage.removeItem(TOKEN_KEY);
    setUser(null);
    setResumes([]);
    setCandidates([]);
    setPage('landing');
  };

  const downloadShortlist = () => {
    const selected = candidates.filter((candidate) => candidate.shortlisted);
    const rows = [['Name', 'Email', 'Match score', 'Matching skills', 'Missing skills']];
    selected.forEach((candidate) => rows.push([
      candidate.name,
      candidate.email,
      String(candidate.score ?? ''),
      candidate.match?.skillsPresent.join('; ') ?? '',
      candidate.match?.skillsMissing.join('; ') ?? '',
    ]));
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'talentsync-shortlist.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const downloadUploadIssues = () => {
    const rows = [['CSV row', 'Candidate', 'Issue'], ...uploadIssues.map((item) => [String(item.row), item.name, item.reason])];
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'talentsync-import-issues.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const pageTitle = page === 'overview'
    ? user?.role === 'recruiter' ? 'Hiring overview' : 'Your career workspace'
    : navigation.find((item) => item.id === page)?.label ?? page;

  if (!user && page === 'auth') {
    return (
      <div className="auth-shell">
        <ThemeToggle theme={theme} onToggle={toggleTheme} className="floating-theme-toggle" />
        <div className="auth-brand"><LogoMark /><span>TalentSync <b>AI</b></span></div>
        <div className="auth-layout">
          <section className="auth-story">
            <div className="eyebrow"><Sparkles size={15} /> LOCAL-FIRST CAREER INTELLIGENCE</div>
            <h1>Make your next move<br /><span>with clarity.</span></h1>
            <p>One thoughtful workspace for a stronger resume, sharper job matches, and more human hiring.</p>
            <div className="story-foot"><ShieldCheck size={17} /> Your career data stays in your local workspace.</div>
            <div className="auth-orbit"><div /><div /><div /></div>
          </section>
          <form className="auth-card" onSubmit={runAuth}>
            <div className="auth-card-heading"><span className="eyebrow">WELCOME TO TALENTSYNC</span><h2>{authMode === 'register' ? 'Create your workspace' : 'Welcome back'}</h2><p>{authMode === 'register' ? 'Start with a local account. No external AI keys.' : 'Sign in to pick up where you left off.'}</p></div>
            <div className="auth-tabs"><button type="button" className={authMode === 'register' ? 'active' : ''} onClick={() => setAuthMode('register')}>Create account</button><button type="button" className={authMode === 'login' ? 'active' : ''} onClick={() => setAuthMode('login')}>Sign in</button></div>
            {authMode === 'register' && <label className="field-label">Your name<input required minLength={2} placeholder="e.g. Jamie Rivera" value={authForm.name} onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })} /></label>}
            <label className="field-label">Email address<input required type="email" placeholder="you@example.com" value={authForm.email} onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })} /></label>
            <label className="field-label">Password<input required minLength={8} type="password" placeholder="At least 8 characters" value={authForm.password} onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} /></label>
            {authMode === 'register' && <label className="field-label">I’m here as<select value={authForm.role} onChange={(e) => setAuthForm({ ...authForm, role: e.target.value as User['role'] })}><option value="candidate">Candidate / job seeker</option><option value="recruiter">Recruiter / hiring team</option></select></label>}
            {authError && <p className="inline-error">{authError}</p>}
            <button className="button button-primary auth-submit" disabled={busy}>{busy ? 'One moment…' : authMode === 'register' ? 'Create my workspace' : 'Sign in'} <ArrowRight size={17} /></button>
            <p className="auth-note"><LockKeyhole size={14} /> Passwords are protected. Analysis runs locally without AI API keys.</p>
          </form>
        </div>
      </div>
    );
  }

  const content = () => {
    if ((!user || user.role === 'candidate') && page === 'templates') {
      return <TemplateGallery
        templates={filteredTemplates}
        categories={templateCategories}
        category={templateCategory}
        search={templateSearch}
        sort={templateSort}
        currentTemplateId={selectedTemplate.id}
        onCategoryChange={setTemplateCategory}
        onSearch={setTemplateSearch}
        onSort={setTemplateSort}
        onPreview={setPreviewTemplate}
        onCustomize={editTemplate}
      />;
    }

    if ((!user || user.role === 'candidate') && page === 'editor') {
      return <div className="studio-page">
        <div className="studio-toolbar">
          <div className="studio-title"><button className="icon-button" onClick={() => setPage('templates')} aria-label="Back to templates"><ArrowLeft size={16} /></button><div><strong>{selectedTemplate.name}</strong><span>{resumeName} · {activeResumeId ? 'Saved resume' : 'New draft'}</span></div></div>
          <div className="studio-actions"><label className="button button-secondary compact"><Upload size={14} /> Upload<input hidden type="file" accept=".pdf,.docx,.txt,.md" onChange={user ? uploadResume : uploadGuestResume} /></label><button className="icon-button" disabled={!undoStack.length} onClick={undoResumeEdit} title="Undo"><Activity size={15} /></button><button className="icon-button" disabled={!redoStack.length} onClick={redoResumeEdit} title="Redo"><ArrowRight size={15} /></button><label className="zoom-control">Zoom <input type="range" min="60" max="120" value={canvasZoom} onChange={(event) => setCanvasZoom(Number(event.target.value))} /><span>{canvasZoom}%</span></label><button className="button button-secondary compact" onClick={downloadResume}><Download size={14} /> Export PDF</button><button className="button button-primary compact" onClick={saveResume} disabled={busy}><Check size={14} /> {busy ? 'Saving…' : 'Save resume'}</button></div>
        </div>
        {!user && uploadSummary.startsWith('Draft saved locally') && <div className="success-note"><Check size={15} /> {uploadSummary}</div>}
        <div className="studio-columns">
          <section className="studio-content-panel">
            <div className="studio-panel-heading"><span className="eyebrow">CONTENT</span><h2>Edit your information</h2><p>Use your own accurate details. No experience or claims are generated.</p></div>
            <label className="field-label">Document title<input value={resumeName} onChange={(event) => setResumeName(event.target.value)} /></label>
            <label className="field-label">Name<input value={parsedResume.header[0] ?? ''} onChange={(event) => updateHeaderLine(0, event.target.value)} placeholder="Your name" /></label>
            <label className="field-label">Contact details<input value={parsedResume.header[1] ?? ''} onChange={(event) => updateHeaderLine(1, event.target.value)} placeholder="Email · phone · portfolio · location" /></label>
            <div className="studio-section-heading"><div><strong>Resume sections</strong><span>Drag or use arrows to reorder</span></div><button className="text-button" onClick={addResumeSection}><Plus size={14} /> Add section</button></div>
            <div className="editable-sections">{resumeSections.map((section, index) => <article
              className={`editable-section ${draggingSection === section.title ? 'dragging' : ''}`}
              key={section.title}
              draggable
              onDragStart={() => setDraggingSection(section.title)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (!draggingSection || draggingSection === section.title) return;
                const next = resumeSections.map((item) => item.title);
                const from = next.indexOf(draggingSection);
                const to = next.indexOf(section.title);
                next.splice(to, 0, ...next.splice(from, 1));
                setSectionOrder(next);
                setDraggingSection('');
              }}
              onDragEnd={() => setDraggingSection('')}
            >
              <div className="editable-section-top"><span className="drag-grip" aria-hidden="true">⠿</span><strong>{section.title}</strong><div><button className="mini-icon" disabled={index === 0} onClick={() => moveResumeSection(section.title, -1)} aria-label={`Move ${section.title} up`}>↑</button><button className="mini-icon" disabled={index === resumeSections.length - 1} onClick={() => moveResumeSection(section.title, 1)} aria-label={`Move ${section.title} down`}>↓</button><button className="mini-icon remove" onClick={() => removeResumeSection(section.title)} aria-label={`Remove ${section.title}`}>×</button></div></div>
              <textarea value={section.body.join('\n')} onChange={(event) => updateSectionBody(section.title, event.target.value)} placeholder={`Add your ${section.title.toLowerCase()} details…`} />
              <label className="hide-section"><input type="checkbox" checked={hiddenSections.includes(section.title)} onChange={(event) => setHiddenSections((items) => event.target.checked ? [...items, section.title] : items.filter((item) => item !== section.title))} /> Hide from exported resume</label>
            </article>)}</div>
          </section>
          <section className="resume-canvas-area"><div className="canvas-toolbar"><span>LIVE PREVIEW <i /> SAVE TO BROWSER</span><span>{resumeText.trim() ? resumeText.trim().split(/\s+/).length : 0} words</span></div><div className="resume-canvas-scroll"><ResumePaper template={selectedTemplate} accent={designAccent} font={designFont} header={parsedResume.header} sections={resumeSections} hiddenSections={hiddenSections} zoom={canvasZoom} /></div></section>
          <aside className="studio-design-panel"><div className="studio-panel-heading"><span className="eyebrow">DESIGN</span><h2>Make it yours</h2><p>Switch styles without losing the resume text.</p></div><label className="field-label">Template<select value={selectedTemplate.id} onChange={(event) => { const template = resumeTemplates.find((item) => item.id === event.target.value); if (template) editTemplate(template); }}>{resumeTemplates.map((template) => <option value={template.id} key={template.id}>{template.name}</option>)}</select></label><label className="field-label">Typeface<select value={designFont} onChange={(event) => setDesignFont(event.target.value as ResumeTemplate['font'])}><option value="helvetica">Clean sans serif</option><option value="times">Classic serif</option><option value="courier">Technical mono</option></select></label><label className="field-label">Accent color<div className="color-control"><input type="color" value={designAccent} onChange={(event) => setDesignAccent(event.target.value)} /><span>{designAccent.toUpperCase()}</span></div></label><div className="field-label">Color palettes<div className="palette-row">{['#6558e8', '#176a70', '#b05545', '#182b47', '#9b506d', '#547a62'].map((color) => <button key={color} style={{ background: color }} onClick={() => setDesignAccent(color)} aria-label={`Use ${color} accent`} />)}</div></div><div className="design-note"><ShieldCheck size={16} /><p>ATS suitability: <strong>{selectedTemplate.ats}</strong>. Visual designs can be harder for some parsers. Keep a plain version when needed.</p></div></aside>
        </div>
      </div>;
    }
    if (!user) return null;

    if (page === 'settings') {
      return <div className="panel settings-panel"><div className="panel-head"><div><h2>Workspace settings</h2><p>Your local account and privacy controls.</p></div><Settings size={19} /></div><div className="profile-card"><div className="avatar large">{user.name.slice(0, 1).toUpperCase()}</div><div><h3>{user.name}</h3><p>{user.email}</p><span className="role-pill">{user.role === 'candidate' ? 'Candidate workspace' : 'Recruiter workspace'}</span></div></div><div className="privacy-note"><ShieldCheck size={19} /><div><strong>Local-first by design</strong><p>Your resume and screening records are stored in the local SQLite database. No external AI provider is called.</p></div></div><button className="button button-quiet" onClick={logout}><LogOut size={16} /> Sign out</button></div>;
    }

    if (user.role === 'candidate' && page === 'overview') {
      const latest = dashboard?.latestResume;
      return <div className="page-stack">
        <div className="welcome-strip"><div><span className="eyebrow">YOUR NEXT STEP, IN FOCUS</span><h2>Welcome back, {user.name.split(' ')[0]}.</h2><p>Build your profile with practical feedback grounded in your own resume.</p></div><button className="button button-primary" onClick={() => setPage('resume')}><Plus size={16} /> Add a resume</button></div>
        <div className="metric-grid"><Metric label="Resume score" value={latest ? `${latest.score}` : '—'} unit={latest ? '/ 100' : ''} icon={FileText} tone="violet" note={latest ? latest.name : 'Upload to get started'} /><Metric label="Recognized skills" value={latest?.skills.length ?? '—'} icon={WandSparkles} tone="green" note="Extracted from your resume" /><Metric label="Saved resumes" value={dashboard?.resumeCount ?? 0} icon={ClipboardList} tone="amber" note="Private to this account" /><Metric label="Job matches" value={dashboard?.recentMatches?.length ?? 0} icon={Target} tone="blue" note="Local TF-IDF analysis" /></div>
        <div className="content-grid two">
          <div className="panel"><div className="panel-head"><div><h2>Resume readiness</h2><p>Transparent writing feedback, not a hiring prediction.</p></div><button className="icon-button" onClick={() => setPage('resume')} aria-label="Open resume"><ArrowRight size={17} /></button></div>{latest ? <><div className="score-inline"><strong>{latest.score}</strong><span>/100</span><div className="score-track"><i style={{ width: `${latest.score}%` }} /></div></div><div className="compact-list">{latest.skills.slice(0, 8).map((skill: string) => <span className="skill-tag" key={skill}>{skill}</span>)}</div><p className="muted small">{latest.name} · based on extracted content</p></> : <EmptyState icon={FileSearch} title="Your resume analysis will appear here" text="Upload a PDF or DOCX to see actual sections, skills and improvement ideas." action="Analyze a resume" onClick={() => setPage('resume')} />}</div>
          <div className="panel"><div className="panel-head"><div><h2>Recent job matches</h2><p>Compare your resume with a role description. Remove saved results you no longer need.</p></div><button className="text-button" onClick={() => setPage('matching')}>Explore jobs <ArrowRight size={14} /></button></div>{dashboard?.recentMatches?.length ? <div className="list-rows">{dashboard.recentMatches.map((item: any) => <div className="list-row" key={item.id}><div className="row-icon"><BriefcaseBusiness size={17} /></div><div className="row-main"><strong>{item.job?.title ?? 'Role match'}</strong><span>{item.job?.company ?? item.resumeName}</span></div><ScorePill score={item.score} /><button className="button button-quiet compact" disabled={busy} onClick={() => void deleteSavedMatch(item.id)} aria-label={`Delete saved match for ${item.job?.title ?? 'role'}`}><Trash2 size={14} /> Delete</button></div>)}</div> : <EmptyState icon={Target} title="No matches yet" text="Choose a role and find out which skills align." action="Match a job" onClick={() => setPage('matching')} />}</div>
        </div>
        {resumes.length > 0 && <div className="panel"><div className="panel-head"><div><h2>Your saved resumes</h2><p>Delete documents you no longer want stored in your private workspace.</p></div><button className="text-button" onClick={() => setPage('resume')}>Open studio <ArrowRight size={14} /></button></div><div className="list-rows">{resumes.map((resume) => <div className="list-row" key={resume.id}><div className="row-icon"><FileText size={17} /></div><div className="row-main"><strong>{resume.name}</strong><span>{resume.filename}</span></div><button className="button button-quiet compact" disabled={busy} onClick={() => void deleteSavedResume(resume)} aria-label={`Delete saved resume ${resume.name}`}><Trash2 size={14} /> Delete</button></div>)}</div></div>}
        <div className="panel"><div className="panel-head"><div><h2>Improve with intention</h2><p>Small, evidence-based actions to strengthen your profile.</p></div></div><div className="action-grid"><ActionCard icon={FileSearch} title="Review your resume" text="Understand what reads clearly and what is missing." onClick={() => setPage('resume')} /><ActionCard icon={Target} title="Find a role match" text="Compare your skills against an actual job description." onClick={() => setPage('matching')} /><ActionCard icon={GraduationCap} title="Build a learning plan" text="Turn skill gaps into manageable next steps." onClick={() => setPage('roadmap')} /></div></div>
      </div>;
    }

    if (user.role === 'candidate' && page === 'resume') {
      const scoreData = analysis ? Object.entries(analysis.components).map(([name, value]) => ({ name, score: value })) : [];
      return <div className="page-stack">
        <div className="page-intro"><div><span className="eyebrow">CANDIDATE STUDIO</span><h2>Resume analysis & editor</h2><p>Upload an existing document, review the extracted text, then make and save your own edits.</p></div><div className="button-row"><label className="button button-secondary file-button"><Upload size={16} /> {busy ? 'Processing…' : 'Upload resume'}<input hidden type="file" accept=".pdf,.docx,.txt,.md" onChange={uploadResume} /></label><button className="button button-primary" onClick={saveResume} disabled={busy}><Check size={16} /> Save changes</button></div></div>
        {resumeExtraction && <ExtractionPreviewCard preview={resumeExtraction} actionLabel={busy ? 'Analyzing…' : 'Continue to analysis'} onContinue={continueWithUploadedResume} disabled={busy} />}
        {resumes.length > 0 && <div className="resume-switcher"><span>Editing</span><select value={activeResumeId ?? ''} onChange={(event) => { const selected = resumes.find((item) => item.id === Number(event.target.value)); if (selected) { setActiveResumeId(selected.id); setResumeName(selected.name); setResumeText(selected.text); } }}><option value="" disabled>Choose resume</option>{resumes.map((resume) => <option key={resume.id} value={resume.id}>{resume.name}</option>)}</select><button className="text-button" onClick={downloadResume}><ArrowDownToLine size={15} /> Export as PDF</button><button className="button button-quiet compact" disabled={!activeResume || busy} onClick={() => activeResume && void deleteSavedResume(activeResume)}><Trash2 size={14} /> Delete saved resume</button></div>}
        <CandidateRoleForm
          value={candidateJobForm}
          onChange={setCandidateJobForm}
          onAnalyze={() => { void analyzeCandidateRole(); }}
          busy={busy}
          disabled={!resumeText.trim()}
          buttonLabel="Analyze resume against this role"
        />
        {match && <div className="panel match-result"><span className="eyebrow">ROLE ALIGNMENT · LOCAL ANALYSIS</span><h3>{match.job?.title ?? 'Target role'}{match.job?.company ? ` · ${match.job.company}` : ''}</h3><div className="match-big">{match.score}<span>%</span></div><p>{match.explanation}</p><SkillGroup title="Skills found" items={match.skillsPresent} tone="good" /><SkillGroup title="Skills to build or demonstrate" items={match.skillsMissing} tone="missing" /><button className="button button-secondary" disabled={busy} onClick={() => { void createRoadmap(match.skillsMissing).then(() => setPage('roadmap')); }}>Create a skill roadmap <ArrowRight size={15} /></button></div>}
        <div className="content-grid editor-grid"><div className="panel editor-panel"><div className="panel-head"><div><h2>Resume content</h2><p>Keep claims accurate; the analysis only responds to text present here.</p></div><span className="word-count">{resumeText.trim() ? resumeText.trim().split(/\s+/).length : 0} words</span></div><input className="resume-name" value={resumeName} onChange={(event) => setResumeName(event.target.value)} aria-label="Resume name" /><textarea className="resume-editor" placeholder="Paste your resume text or upload a PDF/DOCX to begin…" value={resumeText} onChange={(event) => setResumeText(event.target.value)} /><div className="editor-actions"><button className="button button-secondary" onClick={saveResume} disabled={busy}>Save draft</button><button className="button button-quiet" onClick={downloadResume} disabled={!resumeText.trim()}><ArrowDownToLine size={15} /> Download PDF</button></div></div><div className="analysis-column">{analysis ? <><div className="panel score-panel"><div className="score-ring" style={{ '--score': `${analysis.score * 3.6}deg` } as React.CSSProperties}><div><strong>{analysis.score}</strong><span>out of 100</span></div></div><h3>Profile readiness</h3><p>{analysis.scoreExplanation}</p></div><div className="panel chart-panel"><div className="panel-head"><div><h2>Score breakdown</h2><p>Weighted writing criteria</p></div></div><div className="chart-box"><ResponsiveContainer width="100%" height="100%"><BarChart data={scoreData} layout="vertical" margin={{ left: 2, right: 12 }}><CartesianGrid stroke="#eef0f5" horizontal={false} /><XAxis type="number" domain={[0, 100]} hide /><YAxis type="category" dataKey="name" width={95} tick={{ fontSize: 11, fill: '#69748a' }} axisLine={false} tickLine={false} /><Tooltip /><Bar dataKey="score" radius={[0, 5, 5, 0]} barSize={13}>{scoreData.map((item, index) => <Cell key={item.name} fill={sectionColors[index % sectionColors.length]} />)}</Bar></BarChart></ResponsiveContainer></div></div><div className="panel"><h3 className="panel-title">Actionable feedback</h3><FeedbackList title="What’s working" items={analysis.strengths} tone="positive" /><FeedbackList title="Areas to strengthen" items={analysis.weaknesses} tone="caution" /><FeedbackList title="Suggested next steps" items={analysis.suggestions} tone="neutral" /></div></> : <div className="panel empty-panel"><EmptyState icon={FileSearch} title="Analysis appears after upload" text="The app reads the document locally, extracts recognizable sections and calculates a transparent writing-readiness score." /></div>}</div></div>
      </div>;
    }

    if (user.role === 'candidate' && page === 'templates') {
      return <TemplateGallery
        templates={filteredTemplates}
        categories={templateCategories}
        category={templateCategory}
        search={templateSearch}
        sort={templateSort}
        currentTemplateId={selectedTemplate.id}
        onCategoryChange={setTemplateCategory}
        onSearch={setTemplateSearch}
        onSort={setTemplateSort}
        onPreview={setPreviewTemplate}
        onCustomize={editTemplate}
      />;
    }

    if (user.role === 'candidate' && page === 'editor') {
      return <div className="studio-page">
        <div className="studio-toolbar">
          <div className="studio-title"><button className="icon-button" onClick={() => setPage('templates')} aria-label="Back to templates"><ArrowLeft size={16} /></button><div><strong>{selectedTemplate.name}</strong><span>{resumeName} · {activeResumeId ? 'Saved resume' : 'New draft'}</span></div></div>
          <div className="studio-actions"><button className="icon-button" disabled={!undoStack.length} onClick={undoResumeEdit} title="Undo"><Activity size={15} /></button><button className="icon-button" disabled={!redoStack.length} onClick={redoResumeEdit} title="Redo"><ArrowRight size={15} /></button><label className="zoom-control">Zoom <input type="range" min="60" max="120" value={canvasZoom} onChange={(event) => setCanvasZoom(Number(event.target.value))} /><span>{canvasZoom}%</span></label><button className="button button-secondary compact" onClick={downloadResume}><Download size={14} /> Export PDF</button><button className="button button-primary compact" onClick={saveResume} disabled={busy}><Check size={14} /> {busy ? 'Saving…' : 'Save resume'}</button></div>
        </div>
        <div className="studio-columns">
          <section className="studio-content-panel">
            <div className="studio-panel-heading"><span className="eyebrow">CONTENT</span><h2>Edit your information</h2><p>Use your own accurate details. No experience or claims are generated.</p></div>
            <label className="field-label">Document title<input value={resumeName} onChange={(event) => setResumeName(event.target.value)} /></label>
            <label className="field-label">Name<input value={parsedResume.header[0] ?? ''} onChange={(event) => updateHeaderLine(0, event.target.value)} placeholder="Your name" /></label>
            <label className="field-label">Contact details<input value={parsedResume.header[1] ?? ''} onChange={(event) => updateHeaderLine(1, event.target.value)} placeholder="Email · phone · portfolio · location" /></label>
            <div className="studio-section-heading"><div><strong>Resume sections</strong><span>Drag or use arrows to reorder</span></div><button className="text-button" onClick={addResumeSection}><Plus size={14} /> Add section</button></div>
            <div className="editable-sections">{resumeSections.map((section, index) => <article
              className="editable-section"
              key={section.title}
              draggable
              onDragStart={() => setDraggingSection(section.title)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (!draggingSection || draggingSection === section.title) return;
                const next = resumeSections.map((item) => item.title);
                const from = next.indexOf(draggingSection);
                const to = next.indexOf(section.title);
                next.splice(to, 0, ...next.splice(from, 1));
                setSectionOrder(next);
                setDraggingSection('');
              }}
              onDragEnd={() => setDraggingSection('')}
            >
              <div className="editable-section-top"><span className="drag-grip" aria-hidden="true">⠿</span><strong>{section.title}</strong><div><button className="mini-icon" disabled={index === 0} onClick={() => moveResumeSection(section.title, -1)} aria-label={`Move ${section.title} up`}>↑</button><button className="mini-icon" disabled={index === resumeSections.length - 1} onClick={() => moveResumeSection(section.title, 1)} aria-label={`Move ${section.title} down`}>↓</button><button className="mini-icon remove" onClick={() => removeResumeSection(section.title)} aria-label={`Remove ${section.title}`}>×</button></div></div>
              <textarea value={section.body.join('\n')} onChange={(event) => updateSectionBody(section.title, event.target.value)} placeholder={`Add your ${section.title.toLowerCase()} details…`} />
              <label className="hide-section"><input type="checkbox" checked={hiddenSections.includes(section.title)} onChange={(event) => setHiddenSections((items) => event.target.checked ? [...items, section.title] : items.filter((item) => item !== section.title))} /> Hide from exported resume</label>
            </article>)}</div>
          </section>
          <section className="resume-canvas-area"><div className="canvas-toolbar"><span>LIVE PREVIEW <i /> SAVED LOCALLY</span><span>{resumeText.trim() ? resumeText.trim().split(/\s+/).length : 0} words</span></div><div className="resume-canvas-scroll"><ResumePaper template={selectedTemplate} accent={designAccent} font={designFont} header={parsedResume.header} sections={resumeSections} hiddenSections={hiddenSections} zoom={canvasZoom} /></div></section>
          <aside className="studio-design-panel"><div className="studio-panel-heading"><span className="eyebrow">DESIGN</span><h2>Make it yours</h2><p>Switch styles without losing the resume text.</p></div><label className="field-label">Template<select value={selectedTemplate.id} onChange={(event) => { const template = resumeTemplates.find((item) => item.id === event.target.value); if (template) editTemplate(template); }}>{resumeTemplates.map((template) => <option value={template.id} key={template.id}>{template.name}</option>)}</select></label><label className="field-label">Typeface<select value={designFont} onChange={(event) => setDesignFont(event.target.value as ResumeTemplate['font'])}><option value="helvetica">Clean sans serif</option><option value="times">Classic serif</option><option value="courier">Technical mono</option></select></label><label className="field-label">Accent color<div className="color-control"><input type="color" value={designAccent} onChange={(event) => setDesignAccent(event.target.value)} /><span>{designAccent.toUpperCase()}</span></div></label><div className="field-label">Color palettes<div className="palette-row">{['#6558e8', '#176a70', '#b05545', '#182b47', '#9b506d', '#547a62'].map((color) => <button key={color} style={{ background: color }} onClick={() => setDesignAccent(color)} aria-label={`Use ${color} accent`} />)}</div></div><div className="design-note"><ShieldCheck size={16} /><p>ATS suitability: <strong>{selectedTemplate.ats}</strong>. Visual designs can be harder for some parsers. Keep a plain version when needed.</p></div></aside>
        </div>
      </div>;
    }

    if (user.role === 'candidate' && page === 'matching') {
      return <div className="page-stack"><div className="page-intro"><div><span className="eyebrow">ROLE ALIGNMENT</span><h2>Job matching</h2><p>Compare a saved resume with a recruiter’s actual role requirements using local TF-IDF and skill overlap.</p></div></div><div className="content-grid match-layout"><div className="panel"><h3 className="panel-title">Set up a comparison</h3><label className="field-label">Resume<select value={activeResumeId ?? ''} onChange={(event) => setActiveResumeId(Number(event.target.value) || null)}><option value="">Select a saved resume</option>{resumes.map((resume) => <option key={resume.id} value={resume.id}>{resume.name}</option>)}</select></label><label className="field-label">Open role<select value={selectedJobId ?? ''} onChange={(event) => setSelectedJobId(Number(event.target.value) || null)}><option value="">Select a role</option>{publicJobs.map((job) => <option key={job.id} value={job.id}>{job.title}{job.company ? ` · ${job.company}` : ''}</option>)}</select></label>{!publicJobs.length && <p className="empty-note">No recruiter roles have been published yet. Check back after a recruiter creates a role.</p>}<button className="button button-primary full-width" disabled={busy || !activeResumeId || !selectedJobId} onClick={analyzeMatch}><Sparkles size={16} /> {busy ? 'Comparing…' : 'Analyze match'}</button></div>{match ? <div className="panel match-result"><span className="eyebrow">LOCAL MATCH SIGNAL</span><div className="match-big">{match.score}<span>%</span></div><p>{match.explanation}</p><SkillGroup title="Skills found" items={match.skillsPresent} tone="good" /><SkillGroup title="Skills not found in this resume" items={match.skillsMissing} tone="missing" /><SkillGroup title="Role terms to review" items={match.keywordsToReview} tone="neutral" /><button className="button button-secondary" onClick={() => { setRoadmap(null); void createRoadmap().then(() => setPage('roadmap')); }}>Create a learning roadmap <ArrowRight size={15} /></button></div> : <div className="panel empty-panel"><EmptyState icon={Target} title="A clear comparison, not a verdict" text="Your result shows what the text supports and what may need further review. It does not predict whether you will be hired." /></div>}</div></div>;
    }

    if (user.role === 'candidate' && page === 'roadmap') {
      return <div className="page-stack">
        <div className="page-intro"><div><span className="eyebrow">PRACTICAL NEXT STEPS</span><h2>Skill roadmap</h2><p>Use a published role in Job matching or enter any target job description below. Roadmap skills come from the gaps found in your resume.</p></div></div>
        <CandidateRoleForm
          value={candidateJobForm}
          onChange={setCandidateJobForm}
          onAnalyze={() => { void generateTargetRoadmap(); }}
          busy={busy}
          disabled={!resumeText.trim()}
          buttonLabel="Analyze role and generate roadmap"
        />
        {!resumeText.trim() && <div className="panel empty-panel"><EmptyState icon={FileText} title="Add a resume first" text="Upload or save a resume in Resume studio so the role comparison can identify skills that are not in your content." action="Open Resume studio" onClick={() => setPage('resume')} /></div>}
        {roadmap && (roadmap.steps.length
          ? <div className="roadmap-list">{roadmap.steps.map((step, index) => <article className="roadmap-card" key={step.skill}><div className="roadmap-number">{String(index + 1).padStart(2, '0')}</div><div className="roadmap-body"><span className="eyebrow">{step.priority.toUpperCase()} PRIORITY</span><h3>{step.skill}</h3><p>{step.milestone}</p><div className="resource-list">{step.resources.map((resource) => <span key={resource}><GraduationCap size={14} /> {resource}</span>)}</div></div></article>)}</div>
          : <div className="panel empty-panel"><EmptyState icon={CheckCircle2} title="No missing skills detected" text="The submitted resume text already includes the skills found in this job description. Review the role details if that seems unexpected." /></div>)}
      </div>;
    }

    if (user.role === 'recruiter' && page === 'overview') {
      return <div className="page-stack"><div className="welcome-strip"><div><span className="eyebrow">HIRING, WITH CONTEXT</span><h2>Good work starts with a clear brief.</h2><p>Organize roles, review relevant evidence, and keep final decisions human-led.</p></div><div className="button-row"><button className="button button-secondary" disabled={!activeJobId} onClick={() => setPage('rankings')}><Sparkles size={16} /> Analyze candidates</button><button className="button button-primary" onClick={() => setPage('screening')}><Plus size={16} /> Create a role</button></div></div><div className="metric-grid"><Metric label="Open roles" value={recruiterStats?.openRoles ?? 0} icon={BriefcaseBusiness} tone="violet" note="Your active workspace" /><Metric label="Candidate records" value={recruiterStats?.totalCandidates ?? 0} icon={UsersRound} tone="blue" note="Across your roles" /><Metric label="Reviewed with criteria" value={recruiterStats?.analyzed ?? 0} icon={FileSearch} tone="green" note="Role-related evidence" /><Metric label="Shortlisted" value={recruiterStats?.shortlisted ?? 0} icon={Check} tone="amber" note="Requires recruiter review" /></div><div className="content-grid two"><div className="panel"><div className="panel-head"><div><h2>Role pipeline</h2><p>Roles created in this account.</p></div></div>{jobs.length ? jobs.slice(0, 5).map((job) => <button className={`job-list-item ${activeJobId === job.id ? 'selected' : ''}`} key={job.id} onClick={() => { setActiveJobId(job.id); setPage('rankings'); }}><div className="row-icon"><BriefcaseBusiness size={17} /></div><div className="row-main"><strong>{job.title}</strong><span>{job.company || 'Company not specified'}</span></div><ArrowRight size={15} /></button>) : <EmptyState icon={BriefcaseBusiness} title="No open roles yet" text="Create a role before uploading or evaluating candidate records." action="Create a role" onClick={() => setPage('screening')} />}</div><div className="panel"><div className="panel-head"><div><h2>Review principles</h2><p>Keep the process explainable and grounded.</p></div><ShieldCheck size={19} /></div><div className="principle-list"><p><Check size={16} /> Assess job-relevant evidence only.</p><p><Check size={16} /> Verify context and qualifications with people.</p><p><Check size={16} /> Never use a score as an automatic rejection.</p></div><div className="average-card"><span>Average match signal</span><strong>{recruiterStats?.averageMatch ?? 0}<small>%</small></strong><p>Based on screened records in your workspace.</p></div></div></div>{jobs.length > 0 && <section className="panel"><div className="panel-head"><div><h2>Saved roles</h2><p>Delete a role and its associated candidate records when they are no longer needed.</p></div></div><div className="list-rows">{jobs.map((job) => <div className="list-row" key={job.id}><div className="row-icon"><BriefcaseBusiness size={17} /></div><div className="row-main"><strong>{job.title}</strong><span>{job.company || 'Company not specified'}</span></div><button className="button button-quiet compact" disabled={busy} onClick={() => void deleteSavedJob(job)} aria-label={`Delete saved role ${job.title}`}><Trash2 size={14} /> Delete role</button></div>)}</div></section>}</div>;
    }

    if (user.role === 'recruiter' && page === 'bulk-upload') {
      return <BulkResumeUpload
        jobs={jobs}
        activeJobId={activeJobId}
        candidates={candidates}
        shortlistUpdatingIds={shortlistUpdatingIds}
        candidateDeletingIds={candidateDeletingIds}
        onSelectJob={setActiveJobId}
        onRefresh={refreshCandidates}
        onCreateJob={() => setPage('screening')}
        onToggleShortlist={toggleShortlist}
        onDeleteCandidate={deleteRecruiterCandidate}
      />;
    }

    if (user.role === 'recruiter' && page === 'screening') {
      return <div className="page-stack"><div className="page-intro"><div><span className="eyebrow">HIRING WORKSPACE</span><h2>Role requirements & candidate intake</h2><p>Define role-related criteria first. Then import a CSV with candidate details and resume text.</p></div></div><div className="content-grid two"><form className="panel form-panel" onSubmit={createJob}><div className="panel-head"><div><h2>Create a role</h2><p>Natural-language role description powers the local comparison.</p></div><BriefcaseBusiness size={19} /></div><label className="field-label">Job title<input required minLength={2} placeholder="e.g. Product designer" value={jobForm.title} onChange={(event) => setJobForm({ ...jobForm, title: event.target.value })} /></label><label className="field-label">Company<input placeholder="Company name" value={jobForm.company} onChange={(event) => setJobForm({ ...jobForm, company: event.target.value })} /></label><label className="field-label">Requirements<textarea required minLength={30} placeholder="Describe the responsibilities, must-have skills, experience and qualifications…" value={jobForm.description} onChange={(event) => setJobForm({ ...jobForm, description: event.target.value })} /></label><button className="button button-primary" disabled={busy}><Plus size={16} /> Save role</button></form><div className="panel form-panel"><div className="panel-head"><div><h2>Candidate CSV</h2><p>Accepted columns include name, email, resume_text, skills, education, experience and projects.</p></div><Upload size={19} /></div><label className="field-label">Select role<select value={activeJobId ?? ''} onChange={(event) => setActiveJobId(Number(event.target.value) || null)}><option value="">Choose a saved role</option>{jobs.map((job) => <option key={job.id} value={job.id}>{job.title} · {job.company || 'No company'}</option>)}</select></label><label className={`upload-zone ${!activeJobId ? 'disabled' : ''}`}><input hidden type="file" accept=".csv,text/csv" disabled={!activeJobId || busy} onChange={uploadCandidates} /><div className="upload-icon"><Upload size={19} /></div><strong>{busy ? 'Processing file…' : 'Choose a candidate CSV'}</strong><span>Up to 40 MB · invalid rows are reported without failing the batch</span></label>{uploadSummary && <div className="success-note"><Check size={16} /> {uploadSummary}</div>}<div className="privacy-note"><ShieldCheck size={19} /><div><strong>Screening assistance only</strong><p>Bulk records are scored using text similarity and skill overlap. Scores are not validated hiring predictions.</p></div></div></div></div></div>;
    }

    if (user.role === 'recruiter' && page === 'rankings') {
      const analyzeCurrentRole = async () => {
        setBusy(true);
        setError('');
        try {
          await loadRankings();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Candidates could not be analyzed.');
        } finally {
          setBusy(false);
        }
      };
      return <RecruiterRankings
        jobs={jobs}
        activeJobId={activeJobId}
        candidates={candidates}
        shortlistUpdatingIds={shortlistUpdatingIds}
        candidateDeletingIds={candidateDeletingIds}
        shortlistLimit={shortlistLimit}
        shortlistFilter={rankingFilter}
        search={rankingSearch}
        statusFilter={rankingStatusFilter}
        busy={busy}
        onSelectJob={setActiveJobId}
        onShortlistLimitChange={setShortlistLimit}
        onShortlistFilterChange={setRankingFilter}
        onSearchChange={setRankingSearch}
        onStatusFilterChange={setRankingStatusFilter}
        onAnalyze={analyzeCurrentRole}
        onToggleShortlist={toggleShortlist}
        onDeleteCandidate={deleteRecruiterCandidate}
        onAddCandidates={() => setPage('bulk-upload')}
        onExport={downloadShortlist}
      />;
    }

    if (user.role === 'recruiter' && page === 'compare') {
      const analyzeForCompare = async () => {
        setBusy(true);
        setError('');
        try {
          await loadRankings();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Candidates could not be analyzed.');
        } finally {
          setBusy(false);
        }
      };
      return <RecruiterCompare
        jobs={jobs}
        activeJobId={activeJobId}
        candidates={candidates.filter((candidate) => candidate.score !== null)}
        selectedIds={compareCandidateIds}
        busy={busy}
        onSelectJob={setActiveJobId}
        onSelectCandidates={setCompareCandidateIds}
        onAnalyze={analyzeForCompare}
        onExport={downloadShortlist}
      />;
    }

    if (user.role === 'recruiter' && ['rankings', 'analytics'].includes(page)) {
      const plotted = candidates.filter((candidate) => candidate.score !== null);
      const buckets = [{ label: '0–19', min: 0, max: 19 }, { label: '20–39', min: 20, max: 39 }, { label: '40–59', min: 40, max: 59 }, { label: '60–79', min: 60, max: 79 }, { label: '80–100', min: 80, max: 100 }];
      const scoreDistribution = buckets.map((bucket) => ({ name: bucket.label, count: plotted.filter((candidate) => (candidate.score ?? -1) >= bucket.min && (candidate.score ?? -1) <= bucket.max).length }));
      const shortlist = plotted.filter((candidate) => candidate.shortlisted);
      const visibleCandidates = page === 'rankings' ? plotted.slice(0, shortlistLimit) : plotted;
      const exportButton = <button className="button button-secondary compact" onClick={downloadShortlist}><ArrowDownToLine size={15} /> Export shortlist</button>;
      return <div className="page-stack"><div className="page-intro"><div><span className="eyebrow">HUMAN-LED SCREENING</span><h2>{page === 'rankings' ? 'Candidate ranking' : page === 'compare' ? 'Candidate comparison' : 'Hiring analytics'}</h2><p>Evidence-based signals for your review. Use judgment; do not make automated reject decisions.</p></div><div className="button-row"><select className="job-select" value={activeJobId ?? ''} onChange={(event) => setActiveJobId(Number(event.target.value) || null)}><option value="">Select role</option>{jobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}</select><button className="button button-primary" disabled={!activeJobId || busy} onClick={() => void loadRankings()}><Sparkles size={15} /> {busy ? 'Screening…' : 'Screen candidates'}</button></div></div>{error && <ErrorBanner message={error} onDismiss={() => setError('')} />}{page === 'rankings' && <div className="panel"><div className="panel-head"><div><h2>{activeJob?.title ?? 'Select a role'}</h2><p>{plotted.length} candidates evaluated from their submitted text.</p></div><div className="button-row"><label className="field-inline">Show top<select value={shortlistLimit} onChange={(event) => setShortlistLimit(Number(event.target.value))}>{[5, 10, 25, 50, 100].map((limit) => <option key={limit}>{limit}</option>)}</select></label>{exportButton}</div></div>{visibleCandidates.length ? <div className="table-scroll"><table><thead><tr><th>Candidate</th><th>Match</th><th>Skills found</th><th>Skills to verify</th><th>Decision support</th></tr></thead><tbody>{visibleCandidates.map((candidate, index) => <tr key={candidate.id}><td><div className="candidate-cell"><span className="rank-number">{index + 1}</span><div><strong>{candidate.name}</strong><small>{candidate.email || 'Email not provided'}</small></div></div></td><td><ScorePill score={candidate.score ?? 0} /></td><td>{candidate.match?.skillsPresent.length ? <div className="cell-tags">{candidate.match.skillsPresent.slice(0, 3).map((skill) => <span key={skill}>{skill}</span>)}</div> : <span className="muted">No listed overlap</span>}</td><td>{candidate.match?.skillsMissing.length ? candidate.match.skillsMissing.slice(0, 3).join(', ') : '—'}</td><td><button className={`button compact ${candidate.shortlisted ? 'button-primary' : 'button-secondary'}`} onClick={() => void toggleShortlist(candidate)}>{candidate.shortlisted ? <Check size={14} /> : <Plus size={14} />}{candidate.shortlisted ? 'Shortlisted' : 'Add to review'}</button></td></tr>)}</tbody></table></div> : <EmptyState icon={UsersRound} title="No screened candidates yet" text="Create a role and upload a CSV, then run screening to see candidates here." action="Add candidates" onClick={() => setPage('screening')} />}<p className="table-footnote">The shortlist is a review queue, not a hiring decision. The visible cap only controls this view.</p></div>}{page === 'compare' && <div className="panel"><div className="panel-head"><div><h2>Side-by-side comparison</h2><p>Compares evidence extracted from candidate resumes only.</p></div>{exportButton}</div>{plotted.length >= 2 ? <div className="table-scroll"><table><thead><tr><th>Evidence</th>{plotted.filter((candidate) => candidate.shortlisted).slice(0, 4).map((candidate) => <th key={candidate.id}>{candidate.name}</th>)}</tr></thead><tbody><tr><td>Match signal</td>{plotted.filter((candidate) => candidate.shortlisted).slice(0, 4).map((candidate) => <td key={candidate.id}><ScorePill score={candidate.score ?? 0} /></td>)}</tr><tr><td>Skills present</td>{plotted.filter((candidate) => candidate.shortlisted).slice(0, 4).map((candidate) => <td key={candidate.id}>{candidate.match?.skillsPresent.join(', ') || 'No listed evidence'}</td>)}</tr><tr><td>Skills missing from text</td>{plotted.filter((candidate) => candidate.shortlisted).slice(0, 4).map((candidate) => <td key={candidate.id}>{candidate.match?.skillsMissing.join(', ') || 'No listed gaps'}</td>)}</tr><tr><td>Role terms to review</td>{plotted.filter((candidate) => candidate.shortlisted).slice(0, 4).map((candidate) => <td key={candidate.id}>{candidate.match?.keywordsToReview.slice(0, 5).join(', ') || '—'}</td>)}</tr></tbody></table><p className="table-footnote">Shortlist at least two candidates in Candidate ranking to compare them here.</p></div> : <EmptyState icon={UsersRound} title="Choose candidates to compare" text="Screen a role and add at least two candidates to the review shortlist." action="Review rankings" onClick={() => setPage('rankings')} />}</div>}{page === 'analytics' && <div className="content-grid two"><div className="panel"><div className="panel-head"><div><h2>Match-signal distribution</h2><p>{plotted.length} evaluated candidate records</p></div></div><div className="chart-box tall"><ResponsiveContainer width="100%" height="100%"><BarChart data={scoreDistribution}><CartesianGrid stroke="#edf0f5" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} /><Tooltip /><Bar dataKey="count" fill="#6558e8" radius={[5, 5, 0, 0]} /></BarChart></ResponsiveContainer></div></div><div className="panel"><div className="panel-head"><div><h2>Review funnel</h2><p>Actual counts for selected role</p></div></div><div className="chart-box tall"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={[{ name: 'Shortlisted', value: shortlist.length }, { name: 'Not shortlisted', value: Math.max(0, candidates.length - shortlist.length) }]} dataKey="value" nameKey="name" innerRadius={66} outerRadius={100} paddingAngle={4}><Cell fill="#6558e8" /><Cell fill="#e7eaf1" /></Pie><Tooltip /></PieChart></ResponsiveContainer></div><p className="muted small center">{shortlist.length} shortlisted from {candidates.length} candidate records.</p></div><div className="panel"><h2 className="panel-title">Common skills present</h2><div className="compact-list">{Array.from(new Set(plotted.flatMap((candidate) => candidate.match?.skillsPresent ?? []))).slice(0, 16).map((skill) => <span className="skill-tag" key={skill}>{skill}</span>)}{!plotted.length && <p className="muted">Run screening to calculate metrics from current candidate records.</p>}</div></div></div>}</div>;
    }

    return <div className="panel empty-panel"><EmptyState icon={CircleHelp} title="Nothing here yet" text="Choose a workspace section from the left navigation." /></div>;
  };

  if (!user) {
    return (
      <div className="guest-shell">
        {guestHeader}
        <main className="guest-main">
          <button className="back-link" onClick={() => setPage('landing')}><ArrowLeft size={15} /> All workflows</button>
          {content()}
        </main>
        {previewTemplate && <TemplatePreviewDialog
          template={previewTemplate}
          onClose={() => setPreviewTemplate(null)}
          onCustomize={() => { editTemplate(previewTemplate); setPreviewTemplate(null); }}
        />}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <ThemeToggle theme={theme} onToggle={toggleTheme} className="floating-theme-toggle" />
      {mobileNav && <button className="mobile-backdrop" onClick={() => setMobileNav(false)} aria-label="Close navigation" />}
      <aside className={`sidebar ${mobileNav ? 'open' : ''}`}>
        <div className="sidebar-brand"><LogoMark /><span>TalentSync <b>AI</b></span><button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><X size={18} /></button></div>
        <div className="workspace-switch"><span className="workspace-avatar">{user.role === 'candidate' ? <UserRound size={15} /> : <BriefcaseBusiness size={15} />}</span><div><strong>{user.role === 'candidate' ? 'Career workspace' : 'Hiring workspace'}</strong><span>Local account</span></div><ChevronDown size={15} /></div>
        <span className="nav-caption">WORKSPACE</span>
        <nav className="side-nav">{navigation.map((item) => <button className={page === item.id ? 'active' : ''} key={item.id} onClick={() => { setPage(item.id); setMobileNav(false); setError(''); }}><item.icon size={18} /><span>{item.label}</span>{item.id === 'screening' && jobs.length > 0 && <span className="nav-count">{jobs.length}</span>}</button>)}</nav>
        <div className="sidebar-bottom"><button className={page === 'settings' ? 'active' : ''} onClick={() => { setPage('settings'); setMobileNav(false); }}><Settings size={18} /><span>Settings</span></button><div className="side-help"><div className="help-mark"><CircleHelp size={17} /></div><div><strong>Local-first workspace</strong><p>No external AI keys or calls.</p></div></div><button className="user-switch" onClick={() => setPage('settings')}><div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div><div className="user-meta"><strong>{user.name}</strong><span>{user.role === 'candidate' ? 'Candidate' : 'Recruiter'}</span></div><Settings size={16} /></button></div>
      </aside>
      <main className="main-shell"><header className="topbar"><button className="icon-button menu-button" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={19} /></button><div className="breadcrumb"><span>Workspace</span><b>/</b><strong>{pageTitle}</strong></div><div className="topbar-right"><span className="local-badge"><span /> Local analysis</span><button className="topbar-avatar" onClick={() => setPage('settings')} title="Account settings">{user.name.slice(0, 1).toUpperCase()}</button></div></header>
        <div className="page-container">
          {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
          {uploadSummary && <div className="success-note upload-result"><Check size={16} /><span>{uploadSummary}</span>{uploadIssues.length > 0 && <button className="text-button" onClick={downloadUploadIssues}><ArrowDownToLine size={14} /> Download row report</button>}</div>}
          {content()}
          <footer className="app-footer"><span>TalentSync AI <i>·</i> Where Talent Meets Opportunity.</span><span>Local screening support · Human review always matters.</span></footer>
        </div>
      </main>
      {previewTemplate && <TemplatePreviewDialog
        template={previewTemplate}
        onClose={() => setPreviewTemplate(null)}
        onCustomize={() => { editTemplate(previewTemplate); setPreviewTemplate(null); }}
      />}
    </div>
  );
}

type BulkFileStatus = 'queued' | 'uploading' | 'processing' | 'done' | 'failed' | 'duplicate';
type BulkUploadItem = {
  id: string;
  file: File;
  progress: number;
  status: BulkFileStatus;
  message: string;
};
type CandidateProfileDraft = {
  name: string;
  email: string;
  phone: string;
  skills: string;
  education: string;
  experience: string;
  projects: string;
  certifications: string;
};

function ThemeToggle({
  theme,
  onToggle,
  className = '',
}: {
  theme: 'light' | 'dark';
  onToggle: () => void;
  className?: string;
}) {
  const Icon = theme === 'dark' ? Sun : Moon;
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  return <button className={`theme-toggle ${className}`} type="button" onClick={onToggle} aria-label={label} title={label}>
    <Icon size={15} /><span>{theme === 'dark' ? 'Dark' : 'Light'}</span>
  </button>;
}

function CandidateRoleForm({
  value,
  onChange,
  onAnalyze,
  busy,
  disabled,
  buttonLabel,
}: {
  value: { title: string; company: string; description: string };
  onChange: (value: { title: string; company: string; description: string }) => void;
  onAnalyze: () => void;
  busy: boolean;
  disabled: boolean;
  buttonLabel: string;
}) {
  return <form className="panel form-panel" onSubmit={(event) => { event.preventDefault(); onAnalyze(); }}>
    <div className="panel-head"><div><h2>Choose your target role</h2><p>Paste a real job description to identify skills not yet evidenced in your resume.</p></div><BriefcaseBusiness size={19} /></div>
    <label className="field-label">Job title<input required minLength={2} maxLength={150} placeholder="e.g. Data analyst" value={value.title} onChange={(event) => onChange({ ...value, title: event.target.value })} /></label>
    <label className="field-label">Company <span className="muted small">Optional</span><input maxLength={150} placeholder="Company name" value={value.company} onChange={(event) => onChange({ ...value, company: event.target.value })} /></label>
    <label className="field-label">Job description<textarea className="job-description-input" required minLength={30} maxLength={20_000} placeholder="Paste the role responsibilities and qualifications…" value={value.description} onChange={(event) => onChange({ ...value, description: event.target.value })} /></label>
    <button className="button button-primary" disabled={disabled || busy} type="submit"><Sparkles size={16} /> {busy ? 'Analyzing locally…' : buttonLabel}</button>
  </form>;
}

function RecruiterRankings({
  jobs,
  activeJobId,
  candidates,
  shortlistUpdatingIds,
  candidateDeletingIds,
  shortlistLimit,
  shortlistFilter,
  search,
  statusFilter,
  busy,
  onSelectJob,
  onShortlistLimitChange,
  onShortlistFilterChange,
  onSearchChange,
  onStatusFilterChange,
  onAnalyze,
  onToggleShortlist,
  onDeleteCandidate,
  onAddCandidates,
  onExport,
}: {
  jobs: Job[];
  activeJobId: number | null;
  candidates: Candidate[];
  shortlistUpdatingIds: number[];
  candidateDeletingIds: number[];
  shortlistLimit: number;
  shortlistFilter: 'all' | 'shortlisted';
  search: string;
  statusFilter: string;
  busy: boolean;
  onSelectJob: (id: number | null) => void;
  onShortlistLimitChange: (limit: number) => void;
  onShortlistFilterChange: (filter: 'all' | 'shortlisted') => void;
  onSearchChange: (query: string) => void;
  onStatusFilterChange: (status: string) => void;
  onAnalyze: () => Promise<void>;
  onToggleShortlist: (candidate: Candidate) => Promise<void>;
  onDeleteCandidate: (candidate: Candidate) => Promise<void>;
  onAddCandidates: () => void;
  onExport: () => void;
}) {
  const [draftSearch, setDraftSearch] = useState(search);
  const [draftShortlistFilter, setDraftShortlistFilter] = useState(shortlistFilter);
  const [draftStatusFilter, setDraftStatusFilter] = useState(statusFilter);
  useEffect(() => {
    setDraftSearch(search);
    setDraftShortlistFilter(shortlistFilter);
    setDraftStatusFilter(statusFilter);
  }, [activeJobId, search, shortlistFilter, statusFilter]);
  const query = search.trim().toLowerCase();
  const filtered = candidates.filter((candidate) =>
    (shortlistFilter === 'all' || candidate.shortlisted)
    && (statusFilter === 'all' || candidate.reviewStatus === statusFilter)
    && (!query || [
      candidate.name,
      candidate.email,
      candidate.resumeFilename,
      candidate.resumeText,
      candidate.profile?.skills?.join(' '),
      candidate.profile?.education,
      candidate.profile?.experience,
      candidate.profile?.projects,
      candidate.match?.skillsPresent.join(' '),
      candidate.match?.skillsMissing.join(' '),
    ].filter(Boolean).join(' ').toLowerCase().includes(query)),
  );
  const visible = filtered
    .sort((left, right) => (right.score ?? -1) - (left.score ?? -1))
    .slice(0, shortlistLimit);
  const shortlistUpdating = new Set(shortlistUpdatingIds);
  const filtersChanged = draftSearch !== search
    || draftShortlistFilter !== shortlistFilter
    || draftStatusFilter !== statusFilter;
  const applyFilters = () => {
    onSearchChange(draftSearch);
    onShortlistFilterChange(draftShortlistFilter);
    onStatusFilterChange(draftStatusFilter);
  };

  return <div className="page-stack">
    <div className="page-intro"><div><span className="eyebrow">HUMAN-LED SCREENING</span><h2>Candidate ranking</h2><p>Analyze applicants against a role, search resume details, and filter review status. Match scores are decision support, not hiring decisions.</p></div>
      <div className="button-row"><select className="job-select" value={activeJobId ?? ''} onChange={(event) => onSelectJob(Number(event.target.value) || null)}><option value="">Select role</option>{jobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}</select><button className="button button-primary" disabled={!activeJobId || !candidates.length || busy} onClick={() => void onAnalyze()}><Sparkles size={15} /> {busy ? 'Analyzing…' : 'Analyze candidates'}</button><button className="button button-secondary compact" disabled={!candidates.some((candidate) => candidate.shortlisted)} onClick={onExport}><Download size={14} /> Export shortlist</button></div>
    </div>
    <section className="panel">
      <div className="panel-head"><div><h2>{jobs.find((job) => job.id === activeJobId)?.title ?? 'Select a role'}</h2><p>{filtered.length} matching · {candidates.length} total applicants in this role</p></div><label className="field-inline">Show top<select value={shortlistLimit} onChange={(event) => onShortlistLimitChange(Number(event.target.value))}>{[5, 10, 25, 50, 100].map((limit) => <option key={limit} value={limit}>{limit}</option>)}</select></label></div>
      <div className="bulk-candidate-tools">
        <label className="search-field"><Search size={15} /><input placeholder="Search name, email, resume, education, or skills…" value={draftSearch} onChange={(event) => setDraftSearch(event.target.value)} /></label>
        <div className="button-row"><label className="field-inline">Status<select value={draftStatusFilter} onChange={(event) => setDraftStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="Analyzed">Analyzed</option><option value="AI shortlisted">AI shortlisted</option><option value="Manually shortlisted">Manually shortlisted</option><option value="Reviewed">Reviewed</option></select></label><button className={`filter-chip ${draftShortlistFilter === 'all' ? 'selected' : ''}`} onClick={() => setDraftShortlistFilter('all')}>All</button><button className={`filter-chip ${draftShortlistFilter === 'shortlisted' ? 'selected' : ''}`} onClick={() => setDraftShortlistFilter('shortlisted')}>Shortlisted</button><button className="button button-primary compact" disabled={!filtersChanged} onClick={applyFilters}>Apply filters</button></div>
      </div>
      <p className="muted small">Showing {visible.length} of {filtered.length} filtered candidates{filtered.length > visible.length ? ` (top ${shortlistLimit})` : ''}.</p>
      {visible.length ? <div className="table-scroll"><table><thead><tr><th>Candidate</th><th>Match</th><th>Skills found</th><th>Skills to verify</th><th>Review status</th><th>Action</th><th>Delete</th></tr></thead><tbody>{visible.map((candidate, index) => <tr key={candidate.id}><td><div className="candidate-cell"><span className="rank-number">{index + 1}</span><div><strong>{candidate.name || 'Unavailable'}</strong><small>{candidate.email || 'Email not provided'}</small></div></div></td><td><ScorePill score={candidate.score ?? 0} /></td><td>{candidate.match?.skillsPresent.length ? <div className="cell-tags">{candidate.match.skillsPresent.slice(0, 3).map((skill) => <span key={skill}>{skill}</span>)}</div> : <span className="muted">No listed overlap</span>}</td><td>{candidate.match?.skillsMissing.length ? candidate.match.skillsMissing.slice(0, 3).join(', ') : '—'}</td><td><span className={`review-badge ${(candidate.reviewStatus ?? '').toLowerCase().replaceAll(' ', '-')}`}>{candidate.reviewStatus ?? 'Pending review'}</span></td><td><button className={`button compact ${candidate.shortlisted ? 'button-primary' : 'button-secondary'}`} disabled={shortlistUpdating.has(candidate.id)} onClick={() => void onToggleShortlist(candidate)}>{shortlistUpdating.has(candidate.id) ? 'Updating…' : candidate.shortlisted ? 'Remove from review' : 'Add to review'}</button></td><td><button className="button button-quiet compact" disabled={candidateDeletingIds.includes(candidate.id)} onClick={() => void onDeleteCandidate(candidate)} aria-label={`Delete ${candidate.name || 'candidate'}`}>{candidateDeletingIds.includes(candidate.id) ? 'Deleting…' : <><Trash2 size={14} /> Delete</>}</button></td></tr>)}</tbody></table></div> : <EmptyState icon={UsersRound} title={candidates.length ? 'No applicants match these filters' : 'No candidates to analyze yet'} text={candidates.length ? 'Try another search or clear the shortlist/status filters.' : 'Add resumes in the candidate intake page, then analyze them against the selected role.'} action={candidates.length ? undefined : 'Add candidates'} onClick={candidates.length ? undefined : onAddCandidates} />}
      <p className="table-footnote">Analysis compares submitted resume text with the selected job description. Review original resumes before decisions.</p>
    </section>
  </div>;
}

function RecruiterCompare({
  jobs,
  activeJobId,
  candidates,
  selectedIds,
  busy,
  onSelectJob,
  onSelectCandidates,
  onAnalyze,
  onExport,
}: {
  jobs: Job[];
  activeJobId: number | null;
  candidates: Candidate[];
  selectedIds: number[];
  busy: boolean;
  onSelectJob: (id: number | null) => void;
  onSelectCandidates: (ids: number[]) => void;
  onAnalyze: () => Promise<void>;
  onExport: () => void;
}) {
  const selected = selectedIds
    .map((id) => candidates.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is Candidate => candidate !== undefined);
  const toggleCandidate = (candidateId: number) => {
    const alreadySelected = selectedIds.includes(candidateId);
    if (!alreadySelected && selectedIds.length >= 4) return;
    onSelectCandidates(alreadySelected
      ? selectedIds.filter((id) => id !== candidateId)
      : [...selectedIds, candidateId]);
  };

  return <div className="page-stack">
    <div className="page-intro">
      <div><span className="eyebrow">EVIDENCE SIDE BY SIDE</span><h2>Candidate comparison</h2><p>Select two to four analyzed candidates. Comparison is independent of shortlist status.</p></div>
      <div className="button-row">
        <select className="job-select" value={activeJobId ?? ''} onChange={(event) => onSelectJob(Number(event.target.value) || null)} aria-label="Select role to compare">
          <option value="">Select role</option>
          {jobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
        </select>
        <button className="button button-primary" disabled={!activeJobId || busy} onClick={() => void onAnalyze()}><Sparkles size={15} /> {busy ? 'Screening…' : 'Screen candidates'}</button>
        <button className="button button-secondary compact" onClick={onExport}><ArrowDownToLine size={15} /> Export shortlist</button>
      </div>
    </div>
    <section className="panel">
      <div className="panel-head"><div><h2>{jobs.find((job) => job.id === activeJobId)?.title ?? 'Choose a role'}</h2><p>{candidates.length} analyzed candidates · {selected.length} selected</p></div><span className="muted small">Maximum 4 candidates</span></div>
      {candidates.length ? <div className="candidate-compare-picker">
        {candidates.map((candidate) => <label className="compare-candidate-option" key={candidate.id}>
          <input
            type="checkbox"
            checked={selectedIds.includes(candidate.id)}
            disabled={!selectedIds.includes(candidate.id) && selectedIds.length >= 4}
            onChange={() => toggleCandidate(candidate.id)}
          />
          <span className="row-main"><strong>{candidate.name || 'Unavailable'}</strong><span>{candidate.email || candidate.resumeFilename || 'Candidate details unavailable'}</span></span>
          <ScorePill score={candidate.score ?? 0} />
        </label>)}
      </div> : <EmptyState icon={UsersRound} title="No analyzed candidates yet" text="Select a role and screen its candidate records before comparing." />}
      {selected.length >= 2 ? <div className="table-scroll"><table className="comparison-table">
        <thead><tr><th>Evidence</th>{selected.map((candidate) => <th key={candidate.id}>{candidate.name || 'Unavailable'}<small>{candidate.email || 'Email not provided'}</small></th>)}</tr></thead>
        <tbody>
          <tr><td>Match signal</td>{selected.map((candidate) => <td key={candidate.id}><ScorePill score={candidate.score ?? 0} /></td>)}</tr>
          <tr><td>Skills found</td>{selected.map((candidate) => <td key={candidate.id}>{candidate.match?.skillsPresent.join(', ') || 'No listed evidence'}</td>)}</tr>
          <tr><td>Skills missing from text</td>{selected.map((candidate) => <td key={candidate.id}>{candidate.match?.skillsMissing.join(', ') || 'No listed gaps'}</td>)}</tr>
          <tr><td>Role terms to review</td>{selected.map((candidate) => <td key={candidate.id}>{candidate.match?.keywordsToReview.slice(0, 5).join(', ') || '—'}</td>)}</tr>
          <tr><td>Relevant projects</td>{selected.map((candidate) => <td key={candidate.id}>{candidate.match?.relevantProjects?.join(' · ') || candidate.profile?.projects || 'Not listed'}</td>)}</tr>
          <tr><td>Resume evidence</td>{selected.map((candidate) => <td key={candidate.id}>{candidate.match?.relevantEvidence?.slice(0, 3).join(' · ') || 'Review original resume'}</td>)}</tr>
        </tbody>
      </table></div> : <p className="table-footnote">Choose at least two candidates above to see their evidence side by side.</p>}
      <p className="table-footnote">Comparison summarizes resume evidence only; it is not an automated hiring decision.</p>
    </section>
  </div>;
}

function BulkResumeUpload({
  jobs,
  activeJobId,
  candidates,
  shortlistUpdatingIds,
  candidateDeletingIds,
  onSelectJob,
  onRefresh,
  onCreateJob,
  onToggleShortlist,
  onDeleteCandidate,
}: {
  jobs: Job[];
  activeJobId: number | null;
  candidates: Candidate[];
  shortlistUpdatingIds: number[];
  candidateDeletingIds: number[];
  onSelectJob: (id: number | null) => void;
  onRefresh: () => Promise<void>;
  onCreateJob: () => void;
  onToggleShortlist: (candidate: Candidate) => Promise<void>;
  onDeleteCandidate: (candidate: Candidate) => Promise<void>;
}) {
  const activeJob = jobs.find((job) => job.id === activeJobId) ?? null;
  const [files, setFiles] = useState<BulkUploadItem[]>([]);
  const [progressIds, setProgressIds] = useState<string[]>([]);
  const [detailsCsv, setDetailsCsv] = useState<File | null>(null);
  const [requiredSkills, setRequiredSkills] = useState('');
  const [processing, setProcessing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadMessage, setUploadMessage] = useState('');
  const [shortlistSize, setShortlistSize] = useState(10);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidateFilter, setCandidateFilter] = useState<'all' | 'shortlisted'>('all');
  const [candidateStatusFilter, setCandidateStatusFilter] = useState('all');
  const [candidateSkillFilter, setCandidateSkillFilter] = useState<'all' | 'missing' | 'complete'>('all');
  const [scoreSort, setScoreSort] = useState<'high' | 'low'>('high');
  const [appliedCandidateSearch, setAppliedCandidateSearch] = useState('');
  const [appliedCandidateFilter, setAppliedCandidateFilter] = useState<'all' | 'shortlisted'>('all');
  const [appliedCandidateStatusFilter, setAppliedCandidateStatusFilter] = useState('all');
  const [appliedCandidateSkillFilter, setAppliedCandidateSkillFilter] = useState<'all' | 'missing' | 'complete'>('all');
  const [appliedScoreSort, setAppliedScoreSort] = useState<'high' | 'low'>('high');
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null);
  const [profileDraft, setProfileDraft] = useState<CandidateProfileDraft | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    setRequiredSkills(activeJob?.requiredSkills?.join(', ') ?? '');
  }, [activeJobId, activeJob?.requiredSkills]);

  const addFiles = (selected: FileList | File[]) => {
    const incoming = Array.from(selected);
    setFiles((current) => {
      const known = new Set(current.map((item) => `${item.file.name}:${item.file.size}:${item.file.lastModified}`));
      const next = incoming
        .filter((file) => !known.has(`${file.name}:${file.size}:${file.lastModified}`))
        .map((file) => ({
          id: `${file.name}:${file.size}:${file.lastModified}`,
          file,
          progress: 0,
          status: 'queued' as const,
          message: '',
        }));
      return [...current, ...next];
    });
    setUploadError('');
  };

  const removeFile = (fileId: string) => {
    setFiles((current) => current.filter((item) => item.id !== fileId));
  };

  const processFiles = async (targetFiles: BulkUploadItem[]) => {
    if (!activeJobId) {
      setUploadError('Select a role before processing candidate resumes.');
      return;
    }
    if (!targetFiles.length) {
      setUploadError('Choose at least one PDF, DOCX, or ZIP resume to process.');
      return;
    }

    setProcessing(true);
    setUploadError('');
    setUploadMessage('');
    setProgressIds(targetFiles.map((item) => item.id));
    try {
      await api(`/api/jobs/${activeJobId}/skills`, {
        method: 'PATCH',
        body: JSON.stringify({
          required_skills: requiredSkills.split(',').map((skill) => skill.trim()).filter(Boolean),
        }),
      });
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : 'Required skills could not be saved.');
      setProcessing(false);
      return;
    }

    let nextIndex = 0;
    let successful = 0;
    let failed = 0;
    let duplicates = 0;
    const worker = async () => {
      while (nextIndex < targetFiles.length) {
        const index = nextIndex;
        nextIndex += 1;
        const item = targetFiles[index];
        const fileIndex = files.findIndex((entry) => entry.id === item.id);
        setFiles((current) => current.map((entry) => entry.id === item.id
          ? { ...entry, progress: 0, status: 'uploading', message: 'Uploading to local processor…' }
          : entry));
        const body = new FormData();
        body.append('files', item.file);
        body.append('file_index', String(Math.max(fileIndex, 0)));
        if (detailsCsv) body.append('candidate_csv', detailsCsv);
        try {
          const result = await apiWithProgress<{
            results: { filename: string; status: string; error?: string; qualityWarning?: string }[];
            successCount: number;
            failedCount: number;
            duplicateCount: number;
          }>(
            `/api/jobs/${activeJobId}/candidates/bulk-upload`,
            body,
            (progress) => setFiles((current) => current.map((entry) => entry.id === item.id
            ? { ...entry, progress: Math.round(progress * 0.7), status: 'uploading', message: `Uploading ${progress}%` }
              : entry)),
            () => setFiles((current) => current.map((entry) => entry.id === item.id
            ? { ...entry, progress: 70, status: 'processing', message: 'Extracting and scoring locally…' }
              : entry)),
          );
          successful += result.successCount;
          failed += result.failedCount;
          duplicates += result.duplicateCount;
          const status: BulkFileStatus = result.successCount > 0
            ? (result.failedCount > 0 ? 'failed' : 'done')
            : result.duplicateCount > 0 && result.failedCount === 0 ? 'duplicate' : 'failed';
          const detail = result.results
            .filter((row) => row.status !== 'success')
            .map((row) => `${row.filename}: ${row.error ?? row.status}`)
            .slice(0, 3)
            .join(' · ');
          const message = `${result.successCount} saved${result.duplicateCount ? ` · ${result.duplicateCount} duplicate` : ''}${result.failedCount ? ` · ${result.failedCount} failed` : ''}${detail ? ` — ${detail}` : ''}`;
          setFiles((current) => current.map((entry) => entry.id === item.id
            ? { ...entry, progress: 100, status, message }
            : entry));
        } catch (cause) {
          failed += 1;
          setFiles((current) => current.map((entry) => entry.id === item.id
            ? { ...entry, status: 'failed', message: cause instanceof Error ? cause.message : 'Processing failed.' }
            : entry));
        }
      }
    };

    await Promise.all([worker(), worker()]);
    setProcessing(false);
    setUploadMessage(`${successful} resume${successful === 1 ? '' : 's'} analyzed · ${failed} failed · ${duplicates} duplicate${duplicates === 1 ? '' : 's'}.`);
    try {
      await onRefresh();
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : 'Resumes were processed, but the candidate list could not be refreshed.');
    }
  };

  const shortlistTopCandidates = async () => {
    if (!activeJobId) return;
    setProcessing(true);
    setUploadError('');
    try {
      const result = await api<{ shortlistedCount: number }> (`/api/jobs/${activeJobId}/shortlist`, {
        method: 'POST',
        body: JSON.stringify({ limit: shortlistSize }),
      });
      setUploadMessage(`AI shortlist updated: ${result.shortlistedCount} candidate${result.shortlistedCount === 1 ? '' : 's'} flagged for human review.`);
      await onRefresh();
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : 'AI shortlist could not be updated.');
    } finally {
      setProcessing(false);
    }
  };

  const analyzeCandidates = async () => {
    if (!activeJobId || !candidates.length) return;
    setProcessing(true);
    setUploadError('');
    setUploadMessage('');
    try {
      await api(`/api/jobs/${activeJobId}/skills`, {
        method: 'PATCH',
        body: JSON.stringify({
          required_skills: requiredSkills.split(',').map((skill) => skill.trim()).filter(Boolean),
        }),
      });
      const result = await api<{ candidates: Candidate[] }>(`/api/jobs/${activeJobId}/screen`, { method: 'POST' });
      await onRefresh();
      setUploadMessage(`${result.candidates.length} candidate${result.candidates.length === 1 ? '' : 's'} analyzed against ${activeJob?.title ?? 'this role'}.`);
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : 'Candidates could not be analyzed.');
    } finally {
      setProcessing(false);
    }
  };

  const downloadOriginal = async (candidate: Candidate) => {
    try {
      const headers = new Headers();
      const token = localStorage.getItem(TOKEN_KEY);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const response = await fetch(apiUrl(`/api/candidates/${candidate.id}/resume`), { headers });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.detail || 'Original resume could not be downloaded.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = candidate.resumeFilename || 'candidate-resume';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : 'Original resume could not be downloaded.');
    }
  };

  const openCandidate = (candidate: Candidate) => {
    const profile = candidate.profile ?? {};
    setSelectedCandidate(candidate);
    setProfileDraft({
      name: candidate.name === 'Unavailable' ? '' : candidate.name,
      email: candidate.email,
      phone: profile.phone ?? '',
      skills: (profile.skills ?? []).join(', '),
      education: profile.education ?? '',
      experience: profile.experience ?? '',
      projects: profile.projects ?? '',
      certifications: profile.certifications ?? '',
    });
  };

  const saveCandidateProfile = async () => {
    if (!selectedCandidate || !profileDraft) return;
    setSavingProfile(true);
    setUploadError('');
    try {
      await api(`/api/candidates/${selectedCandidate.id}/profile`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...profileDraft,
          name: profileDraft.name.trim() || 'Unavailable',
          skills: profileDraft.skills.split(',').map((skill) => skill.trim()).filter(Boolean),
        }),
      });
      await onRefresh();
      setSelectedCandidate((candidate) => candidate ? {
        ...candidate,
        name: profileDraft.name.trim() || 'Unavailable',
        email: profileDraft.email.trim(),
        profile: { ...candidate.profile, ...profileDraft, skills: profileDraft.skills.split(',').map((skill) => skill.trim()).filter(Boolean) },
      } : candidate);
      setUploadMessage('Candidate details saved.');
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : 'Candidate details could not be saved.');
    } finally {
      setSavingProfile(false);
    }
  };

  const deleteCandidate = async (candidate: Candidate) => {
    await onDeleteCandidate(candidate);
    if (selectedCandidate?.id === candidate.id) {
      setSelectedCandidate(null);
      setProfileDraft(null);
    }
  };

  const downloadCsv = (onlyShortlisted: boolean) => {
    const rows = [
      ['Name', 'Email', 'Phone', 'Score', 'Skill coverage', 'Skills found', 'Skills missing', 'Review status', 'Resume file'],
      ...candidates
        .filter((candidate) => !onlyShortlisted || candidate.shortlisted)
        .map((candidate) => [
          candidate.name,
          candidate.email || 'Unavailable',
          candidate.profile?.phone || 'Unavailable',
          String(candidate.score ?? ''),
          candidate.match?.skillMatchPercent === null || candidate.match?.skillMatchPercent === undefined ? 'Not listed' : `${candidate.match.skillMatchPercent}%`,
          candidate.match?.skillsPresent.join('; ') ?? '',
          candidate.match?.skillsMissing.join('; ') ?? '',
          candidate.reviewStatus ?? 'Pending review',
          candidate.resumeFilename ?? '',
        ]),
    ];
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = onlyShortlisted ? 'talentsync-shortlist.csv' : 'talentsync-candidates.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadUploadErrors = () => {
    const failedFiles = files.filter((item) => item.status === 'failed');
    const rows = [['Filename', 'Issue'], ...failedFiles.map((item) => [item.file.name, item.message])];
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'talentsync-upload-errors.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const search = appliedCandidateSearch.trim().toLowerCase();
  const visibleCandidates = candidates.filter((candidate) =>
    (appliedCandidateFilter === 'all' || candidate.shortlisted)
    && (appliedCandidateStatusFilter === 'all' || candidate.reviewStatus === appliedCandidateStatusFilter)
    && (appliedCandidateSkillFilter === 'all'
      || (appliedCandidateSkillFilter === 'missing' && Boolean(candidate.match?.skillsMissing.length))
      || (appliedCandidateSkillFilter === 'complete' && Boolean(candidate.match) && !candidate.match?.skillsMissing.length))
    && (!search || [
      candidate.name,
      candidate.email,
      candidate.resumeFilename,
      candidate.resumeText,
      candidate.profile?.phone,
      candidate.profile?.skills?.join(' '),
      candidate.profile?.education,
      candidate.profile?.experience,
      candidate.profile?.projects,
      candidate.profile?.certifications,
      candidate.match?.skillsPresent.join(' '),
      candidate.match?.skillsMissing.join(' '),
    ].filter(Boolean).join(' ').toLowerCase().includes(search)),
  ).sort((left, right) => (appliedScoreSort === 'high' ? -1 : 1) * ((left.score ?? -1) - (right.score ?? -1)));
  const bulkFiltersChanged = candidateSearch !== appliedCandidateSearch
    || candidateFilter !== appliedCandidateFilter
    || candidateStatusFilter !== appliedCandidateStatusFilter
    || candidateSkillFilter !== appliedCandidateSkillFilter
    || scoreSort !== appliedScoreSort;
  const applyBulkFilters = () => {
    setAppliedCandidateSearch(candidateSearch);
    setAppliedCandidateFilter(candidateFilter);
    setAppliedCandidateStatusFilter(candidateStatusFilter);
    setAppliedCandidateSkillFilter(candidateSkillFilter);
    setAppliedScoreSort(scoreSort);
  };
  const shortlistUpdating = new Set(shortlistUpdatingIds);
  const completedFiles = files.filter((item) => ['done', 'failed', 'duplicate'].includes(item.status)).length;
  const progressFiles = files.filter((item) => progressIds.includes(item.id));
  const batchProgress = progressFiles.length ? Math.round(
    progressFiles.reduce((total, item) => total + (item.status === 'done' || item.status === 'failed' || item.status === 'duplicate' ? 100 : item.progress), 0) / progressFiles.length,
  ) : 0;

  return <div className="page-stack bulk-resume-page">
    <div className="page-intro"><div><span className="eyebrow">PRIVATE, LOCAL CANDIDATE INTAKE</span><h2>Bulk resume screening</h2><p>Upload candidate resumes without candidate accounts. Extraction, skill matching, and ranking run locally.</p></div>
      <div className="button-row"><button className="button button-secondary compact" onClick={() => downloadCsv(false)} disabled={!candidates.length}><Download size={14} /> Export results</button><button className="button button-secondary compact" onClick={() => downloadCsv(true)} disabled={!candidates.some((candidate) => candidate.shortlisted)}><Download size={14} /> Export shortlist</button></div>
    </div>
    {!activeJob ? <section className="panel bulk-panel empty-panel"><EmptyState icon={BriefcaseBusiness} title="Create a role before uploading resumes" text="Resume matching needs a job title and description to calculate meaningful skill coverage." action="Create a role" onClick={onCreateJob} /></section> : <>
      <section className="panel bulk-panel">
        <div className="bulk-toolbar"><label className="field-label">Screen for role<select value={activeJobId ?? ''} onChange={(event) => onSelectJob(Number(event.target.value) || null)}>{jobs.map((job) => <option key={job.id} value={job.id}>{job.title}{job.company ? ` · ${job.company}` : ''}</option>)}</select></label>
          <label className="field-label">Required skills <span className="muted small">Comma-separated; used for coverage</span><input value={requiredSkills} onChange={(event) => setRequiredSkills(event.target.value)} placeholder="Python, SQL, React" /></label>
        </div>
        <div className={`bulk-dropzone ${dragging ? 'dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}>
          <div className="bulk-drop-icon"><Upload size={23} /></div><strong>Drop PDF, DOCX, or ZIP resumes here</strong><span>Select several resumes together or choose a ZIP archive. Limit: 8 MB each, 40 MB per upload request.</span>
          <label className="button button-secondary compact"><Plus size={14} /> Choose resumes<input hidden type="file" accept=".pdf,.docx,.zip" multiple onChange={(event) => { if (event.target.files) addFiles(event.target.files); event.target.value = ''; }} /></label>
        </div>
        <div className="bulk-csv-row"><div><FileSpreadsheet size={16} /><span><strong>Optional candidate details CSV</strong><small>Use name, email, phone and filename columns. Add filename for reliable ZIP-to-candidate matching; otherwise rows follow file order.</small></span></div><label className="button button-secondary compact">Choose CSV<input hidden type="file" accept=".csv,text/csv" onChange={(event) => { setDetailsCsv(event.target.files?.[0] ?? null); event.target.value = ''; }} /></label>{detailsCsv && <><span className="file-name">{detailsCsv.name} · {(detailsCsv.size / 1024).toFixed(0)} KB</span><button className="mini-icon remove" onClick={() => setDetailsCsv(null)} aria-label="Remove candidate details CSV"><X size={14} /></button></>}</div>
        {files.length > 0 && <div className="bulk-file-list"><div className="bulk-list-heading"><strong>{files.length} selected</strong><span>{files.reduce((total, item) => total + item.file.size, 0) < 1024 * 1024 ? `${(files.reduce((total, item) => total + item.file.size, 0) / 1024).toFixed(0)} KB` : `${(files.reduce((total, item) => total + item.file.size, 0) / (1024 * 1024)).toFixed(1)} MB`} · {completedFiles} processed</span></div>
          {files.map((item) => <div className="bulk-file-row" key={item.id}><FileText size={17} /><div className="bulk-file-info"><strong>{item.file.name}</strong><small>{(item.file.size / 1024).toFixed(0)} KB · {item.status === 'uploading' ? 'Uploading' : item.status === 'processing' ? 'Extracting and ranking' : item.status === 'done' ? 'Processed' : item.status === 'failed' ? 'Failed' : item.status === 'duplicate' ? 'Duplicate' : 'Ready'}</small>{item.message && <span className={item.status === 'failed' ? 'bulk-error-text' : ''}>{item.message}</span>}<div className="bulk-progress"><i style={{ width: `${item.progress}%` }} /></div></div>{item.status === 'failed' && <button className="button button-secondary compact" disabled={processing} onClick={() => void processFiles([item])}><RefreshCw size={13} /> Retry</button>}<button className="mini-icon remove" disabled={processing} onClick={() => removeFile(item.id)} aria-label={`Remove ${item.file.name}`}><X size={15} /></button></div>)}
          <div className="bulk-total-progress"><div><span>Batch progress</span><strong>{batchProgress}%</strong></div><div className="bulk-progress"><i style={{ width: `${batchProgress}%` }} /></div></div>
        </div>}
        {uploadError && <div className="error-banner"><AlertCircle size={15} /><span>{uploadError}</span><button className="mini-icon" onClick={() => setUploadError('')} aria-label="Dismiss error"><X size={14} /></button></div>}
        {uploadMessage && <div className="success-note"><CheckCircle2 size={15} /><span>{uploadMessage}</span></div>}
        <div className="bulk-actions"><p>Each resume is extracted and scored independently. An unreadable file will not stop the rest of the batch.</p><div className="button-row">{files.some((item) => item.status === 'failed') && <button className="button button-secondary compact" onClick={downloadUploadErrors}><Download size={13} /> Export errors</button>}<button className="button button-primary" disabled={processing || !files.some((item) => item.status === 'queued' || item.status === 'failed')} onClick={() => void processFiles(files.filter((item) => item.status === 'queued' || item.status === 'failed'))}><Sparkles size={15} /> {processing ? 'Analyzing resumes…' : 'Analyze resumes'}</button></div></div>
      </section>

      <section className="panel bulk-panel">
        <div className="bulk-results-header"><div><span className="eyebrow">RANKED FROM RESUME EVIDENCE</span><h2>{candidates.length} candidate{candidates.length === 1 ? '' : 's'}</h2><p>Scores indicate text and skill overlap—not hiring probability. Review resumes before decisions.</p></div>
          <div className="bulk-shortlist-control"><button className="button button-secondary compact" onClick={() => void analyzeCandidates()} disabled={processing || !candidates.length}><RefreshCw size={14} /> {processing ? 'Analyzing…' : 'Analyze candidates'}</button><label className="field-label">AI shortlist top<select value={shortlistSize} onChange={(event) => setShortlistSize(Number(event.target.value))}>{[0, 5, 10, 20, 25, 50, 100].map((limit) => <option key={limit} value={limit}>{limit}</option>)}</select></label><button className="button button-primary compact" onClick={() => void shortlistTopCandidates()} disabled={processing || !candidates.length}><Sparkles size={14} /> AI shortlist</button></div>
        </div>
        <div className="bulk-candidate-tools"><label className="search-field"><Search size={15} /><input placeholder="Search name, resume, contact, education, skills…" value={candidateSearch} onChange={(event) => setCandidateSearch(event.target.value)} /></label><div className="button-row"><label className="field-inline">Status<select value={candidateStatusFilter} onChange={(event) => setCandidateStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="Analyzed">Analyzed</option><option value="AI shortlisted">AI shortlisted</option><option value="Manually shortlisted">Manually shortlisted</option><option value="Reviewed">Reviewed</option></select></label><label className="field-inline">Skills<select value={candidateSkillFilter} onChange={(event) => setCandidateSkillFilter(event.target.value as 'all' | 'missing' | 'complete')}><option value="all">All skill coverage</option><option value="missing">Has missing skills</option><option value="complete">No missing listed skills</option></select></label><label className="field-inline">Score<select value={scoreSort} onChange={(event) => setScoreSort(event.target.value as 'high' | 'low')}><option value="high">High to low</option><option value="low">Low to high</option></select></label><button className={`filter-chip ${candidateFilter === 'all' ? 'selected' : ''}`} onClick={() => setCandidateFilter('all')}>All</button><button className={`filter-chip ${candidateFilter === 'shortlisted' ? 'selected' : ''}`} onClick={() => setCandidateFilter('shortlisted')}>Shortlisted</button><button className="button button-primary compact" disabled={!bulkFiltersChanged} onClick={applyBulkFilters}>Apply filters</button></div></div>
        <p className="muted small">Showing {visibleCandidates.length} of {candidates.length} candidate{candidates.length === 1 ? '' : 's'}.</p>
        {visibleCandidates.length ? <div className="table-scroll"><table className="bulk-candidate-table"><thead><tr><th>Candidate</th><th>Relevance</th><th>Skill coverage</th><th>Skills found</th><th>Skills missing</th><th>Review status</th><th>Resume</th><th>Actions</th></tr></thead><tbody>
          {visibleCandidates.map((candidate, index) => <tr key={candidate.id}><td><div className="candidate-cell"><span className="rank-number">{index + 1}</span><div><strong>{candidate.name || 'Unavailable'}</strong><small>{candidate.email || 'Email unavailable'}</small></div></div></td><td><strong className="bulk-score">{candidate.score ?? '—'}{candidate.score === null ? '' : '%'}</strong></td><td>{candidate.match?.skillMatchPercent === null || candidate.match?.skillMatchPercent === undefined ? <span className="muted">Not listed</span> : `${candidate.match.skillMatchPercent}%`}</td><td><div className="cell-tags">{candidate.match?.skillsPresent.length ? candidate.match.skillsPresent.map((skill) => <span key={skill}>{skill}</span>) : <span className="muted">None detected</span>}</div></td><td><div className="cell-tags missing-tags">{candidate.match?.skillsMissing.length ? candidate.match.skillsMissing.map((skill) => <span key={skill}>{skill}</span>) : <span className="muted">None listed</span>}</div></td><td><span className={`review-badge ${(candidate.reviewStatus ?? '').toLowerCase().replaceAll(' ', '-')}`}>{candidate.reviewStatus ?? 'Pending review'}</span></td><td>{candidate.resumeFilename ? <button className="text-button" onClick={() => void downloadOriginal(candidate)}><Download size={13} /> Original</button> : <span className="muted">Not uploaded</span>}</td><td><div className="button-row"><button className="icon-button" title="View resume and details" aria-label={`View ${candidate.name} resume`} onClick={() => openCandidate(candidate)}><Eye size={14} /></button><button className={`button ${candidate.shortlisted ? 'button-secondary' : 'button-primary'} compact`} disabled={shortlistUpdating.has(candidate.id)} onClick={() => void onToggleShortlist(candidate)}>{shortlistUpdating.has(candidate.id) ? 'Updating…' : candidate.shortlisted ? 'Remove shortlist' : 'Shortlist'}</button><button className="button button-quiet compact" disabled={candidateDeletingIds.includes(candidate.id)} onClick={() => void deleteCandidate(candidate)} aria-label={`Delete ${candidate.name || 'candidate'}`}>{candidateDeletingIds.includes(candidate.id) ? 'Deleting…' : <Trash2 size={14} />}</button></div></td></tr>)}
        </tbody></table></div> : <div className="empty-panel bulk-empty"><EmptyState icon={Search} title={candidates.length ? 'No candidates match this filter' : 'No resumes analyzed yet'} text={candidates.length ? 'Change the search or shortlist filter.' : 'Upload multiple resumes above to start evidence-based screening.'} /></div>}
      </section>
    </>}

    {selectedCandidate && profileDraft && <div className="candidate-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setSelectedCandidate(null); setProfileDraft(null); } }}>
      <section className="candidate-dialog panel" role="dialog" aria-modal="true" aria-labelledby="candidate-dialog-title"><div className="bulk-results-header"><div><span className="eyebrow">{selectedCandidate.resumeFilename || 'Candidate resume'}</span><h2 id="candidate-dialog-title">Review candidate details</h2><p>Extracted values can be edited. Blank information remains unavailable rather than guessed.</p></div><button className="icon-button" onClick={() => { setSelectedCandidate(null); setProfileDraft(null); }} aria-label="Close resume details"><X size={17} /></button></div>
        <div className="candidate-edit-grid">{(['name', 'email', 'phone', 'skills'] as const).map((field) => <label className="field-label" key={field}>{field === 'skills' ? 'Detected skills (comma-separated)' : field[0].toUpperCase() + field.slice(1)}<input value={profileDraft[field]} onChange={(event) => setProfileDraft({ ...profileDraft, [field]: event.target.value })} /></label>)}
          {(['education', 'experience', 'projects', 'certifications'] as const).map((field) => <label className="field-label" key={field}>{field[0].toUpperCase() + field.slice(1)}<textarea value={profileDraft[field]} onChange={(event) => setProfileDraft({ ...profileDraft, [field]: event.target.value })} placeholder="Unavailable if not found in the document" /></label>)}
        </div>
        <div className="resume-preview-heading"><strong>Extracted resume text</strong><div className="button-row">{selectedCandidate.resumeFilename && <button className="button button-secondary compact" onClick={() => void downloadOriginal(selectedCandidate)}><Download size={13} /> Download original</button>}<button className="button button-primary compact" disabled={savingProfile} onClick={() => void saveCandidateProfile()}><Check size={13} /> {savingProfile ? 'Saving…' : 'Save details'}</button></div></div>
        <pre className="candidate-resume-text">{selectedCandidate.resumeText || 'No resume text is available for this candidate.'}</pre>
      </section>
    </div>}
  </div>;
}

function TemplateGallery({
  templates,
  categories,
  category,
  search,
  sort,
  currentTemplateId,
  onCategoryChange,
  onSearch,
  onSort,
  onPreview,
  onCustomize,
}: {
  templates: ResumeTemplate[];
  categories: string[];
  category: string;
  search: string;
  sort: string;
  currentTemplateId: string;
  onCategoryChange: (value: string) => void;
  onSearch: (value: string) => void;
  onSort: (value: string) => void;
  onPreview: (template: ResumeTemplate | null) => void;
  onCustomize: (template: ResumeTemplate) => void;
}) {
  return <div className="page-stack">
    <div className="page-intro"><div><span className="eyebrow">TALENTSYNC DESIGN STUDIO</span><h2>Find your resume’s visual voice.</h2><p>20 original, editable layouts. Choose a structure that fits your story—then customize the content and design.</p></div><span className="template-count">{templates.length} designs</span></div>
    <div className="template-tools"><label className="search-field"><Search size={16} /><input placeholder="Search styles, roles or categories…" value={search} onChange={(event) => onSearch(event.target.value)} /></label><select className="job-select" value={sort} onChange={(event) => onSort(event.target.value)}><option value="featured">Sort: Featured</option><option value="name">Sort: Name</option><option value="ats">ATS-friendly first</option></select></div>
    <div className="category-scroller">{categories.map((item) => <button key={item} className={category === item ? 'selected' : ''} onClick={() => onCategoryChange(item)}>{item}</button>)}</div>
    {templates.length ? <div className="template-market-grid">{templates.map((template) => <article className="market-card" key={template.id}>
      <button className="market-preview-button" onClick={() => onPreview(template)} aria-label={`Preview ${template.name}`}>
        <ResumePaper template={template} accent={template.accent} font={template.font} header={['YOUR NAME', 'Portfolio · Email · City']} sections={[
          { title: 'PROFILE', body: ['A focused introduction highlighting relevant experience and direction.'] },
          { title: 'EXPERIENCE', body: ['Role title · Organization · Dates', 'A concise, evidence-based contribution and outcome.'] },
          { title: 'SKILLS', body: ['Relevant tools, methods and transferable strengths.'] },
          { title: 'EDUCATION', body: ['Degree · Institution · Year'] },
        ]} hiddenSections={[]} zoom={42} compact />
      </button>
      <div className="market-card-details"><div className="market-card-title"><div><h3>{template.name}</h3><span>{template.category}</span></div>{template.id === currentTemplateId && <span className="current-template">CURRENT</span>}</div><p>{template.description}</p><div className="market-card-meta"><span><i style={{ background: template.accent }} />{template.layout.replaceAll('-', ' ')}</span><span className={`ats-tag ${template.ats.toLowerCase()}`}>{template.ats} ATS</span></div><div className="market-card-actions"><button className="button button-secondary compact" onClick={() => onPreview(template)}>Preview</button><button className="button button-primary compact" onClick={() => onCustomize(template)}>Customize <ArrowRight size={13} /></button></div></div>
    </article>)}</div> : <div className="panel empty-panel"><EmptyState icon={Search} title="No designs match these filters" text="Try a different search or category." /></div>}
  </div>;
}

function ExtractionPreviewCard({
  preview,
  previewRef,
  actionLabel,
  onContinue,
  disabled,
}: {
  preview: ExtractionPreview;
  previewRef?: React.RefObject<HTMLElement | null>;
  actionLabel: string;
  onContinue: () => void;
  disabled: boolean;
}) {
  return <section className="extraction-preview panel" ref={previewRef} tabIndex={-1}>
    <div className="extraction-preview-heading">
      <div><span className="eyebrow">EXTRACTION PREVIEW</span><h3>{preview.filename}</h3></div>
      <span className={`extraction-status ${preview.extractionStatus}`}>{preview.extractionStatus === 'ocr' ? 'OCR extracted' : 'Text extracted'}</span>
    </div>
    <div className="extraction-meta"><span>{preview.fileType}</span><span>{preview.pageCount === null ? 'Page count unavailable' : `${preview.pageCount} ${preview.pageCount === 1 ? 'page' : 'pages'}`}</span><span>{preview.text.length.toLocaleString()} characters</span></div>
    {preview.qualityWarning && <p className="extraction-warning"><CircleHelp size={15} />{preview.qualityWarning}</p>}
    <details className="extraction-text-details" open><summary>Review extracted text</summary><pre>{preview.text}</pre></details>
    <div className="extraction-continue"><span>Analysis starts only after you continue.</span><button className="button button-primary compact" onClick={onContinue} disabled={disabled}>{actionLabel} <ArrowRight size={14} /></button></div>
  </section>;
}

function ResumePaper({
  template,
  accent,
  font,
  header,
  sections,
  hiddenSections,
  zoom,
  compact = false,
}: {
  template: ResumeTemplate;
  accent: string;
  font: ResumeTemplate['font'];
  header: string[];
  sections: { title: string; body: string[] }[];
  hiddenSections: string[];
  zoom: number;
  compact?: boolean;
}) {
  const visibleSections = sections.filter((section) => !hiddenSections.includes(section.title));
  const firstColumn = visibleSections.filter((_, index) => index % 2 === 0);
  const secondColumn = visibleSections.filter((_, index) => index % 2 !== 0);
  return <article
    className={`resume-paper ${compact ? 'compact' : ''} layout-${template.layout}`}
    style={{
      '--resume-accent': accent,
      '--resume-paper': template.paper,
      '--resume-zoom': compact ? `${zoom / 90}` : `${zoom / 90}`,
      fontFamily: font === 'times' ? 'Georgia, serif' : font === 'courier' ? '"Courier New", monospace' : 'Arial, sans-serif',
    } as React.CSSProperties}
  >
    <header className="paper-header"><div className="paper-monogram">{(header[0]?.trim()[0] || 'Y').toUpperCase()}</div><div className="paper-heading"><h1>{header[0] || 'YOUR NAME'}</h1><p>{header[1] || 'Email · Phone · City · Portfolio'}</p></div></header>
    <div className="paper-layout-body">
      {template.layout === 'split' || template.layout === 'left-rail' || template.layout === 'color-block'
        ? <><div className="paper-rail">{firstColumn.map((section) => <PaperSection key={section.title} section={section} accent={accent} />)}</div><div className="paper-main">{secondColumn.map((section) => <PaperSection key={section.title} section={section} accent={accent} />)}</div></>
        : template.layout === 'card-grid'
          ? <div className="paper-card-grid">{visibleSections.map((section) => <PaperSection key={section.title} section={section} accent={accent} />)}</div>
          : visibleSections.map((section) => <PaperSection key={section.title} section={section} accent={accent} />)}
    </div>
  </article>;
}

function PaperSection({ section, accent }: { section: { title: string; body: string[] }; accent: string }) {
  return <section className="paper-section">
    <h2 style={{ color: accent }}>{section.title}</h2>
    {section.body.filter((line) => line.trim()).length ? section.body.filter((line) => line.trim()).map((line, index) => <p key={`${section.title}-${index}`}>{line}</p>) : <p className="paper-placeholder">Your information will appear here.</p>}
  </section>;
}

function TemplatePreviewDialog({
  template,
  onClose,
  onCustomize,
}: {
  template: ResumeTemplate;
  onClose: () => void;
  onCustomize: () => void;
}) {
  return <div className="preview-backdrop" role="presentation" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className="preview-dialog" role="dialog" aria-modal="true" aria-labelledby="preview-title">
      <header className="preview-dialog-header"><div><span className="eyebrow">{template.category} · {template.ats} ATS suitability</span><h2 id="preview-title">{template.name}</h2><p>{template.description}</p></div><button className="icon-button" onClick={onClose} aria-label="Close preview"><X size={17} /></button></header>
      <div className="preview-dialog-paper"><ResumePaper template={template} accent={template.accent} font={template.font} header={['YOUR NAME', 'Portfolio · Email · City']} sections={[
        { title: 'PROFILE', body: ['A focused introduction highlighting relevant experience and direction.'] },
        { title: 'EXPERIENCE', body: ['Role title · Organization · Dates', 'A concise, evidence-based contribution and outcome.'] },
        { title: 'SKILLS', body: ['Relevant tools, methods and transferable strengths.'] },
        { title: 'EDUCATION', body: ['Degree · Institution · Year'] },
      ]} hiddenSections={[]} zoom={80} /></div>
      <footer className="preview-dialog-footer"><p>Preview content is illustrative layout text, not a generated resume.</p><div><button className="button button-secondary" onClick={onClose}>Close</button><button className="button button-primary" onClick={onCustomize}>Customize this design <ArrowRight size={14} /></button></div></footer>
    </section>
  </div>;
}

function LogoMark() {
  return <div className="logo-mark" aria-hidden="true"><Link2 size={18} strokeWidth={2.2} /></div>;
}
function Metric({ label, value, unit, icon: Icon, tone, note }: { label: string; value: string | number; unit?: string; icon: typeof FileText; tone: string; note: string }) {
  return <div className="metric-card"><div className={`metric-icon ${tone}`}><Icon size={18} /></div><span className="metric-label">{label}</span><div className="metric-value">{value}<small>{unit}</small></div><span className="metric-note">{note}</span></div>;
}
function EmptyState({ icon: Icon, title, text, action, onClick }: { icon: typeof FileSearch; title: string; text: string; action?: string; onClick?: () => void }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={21} /></div><strong>{title}</strong><p>{text}</p>{action && onClick && <button className="text-button" onClick={onClick}>{action} <ArrowRight size={14} /></button>}</div>;
}
function ActionCard({ icon: Icon, title, text, onClick }: { icon: typeof FileSearch; title: string; text: string; onClick: () => void }) {
  return <button className="action-card" onClick={onClick}><div className="action-icon"><Icon size={19} /></div><strong>{title}</strong><p>{text}</p><ArrowRight className="action-arrow" size={16} /></button>;
}
function ScorePill({ score }: { score: number }) {
  return <span className={`score-pill ${score >= 70 ? 'high' : score >= 40 ? 'mid' : 'low'}`}>{score}<small>%</small></span>;
}
function FeedbackList({ title, items, tone }: { title: string; items: string[]; tone: string }) {
  return <div className="feedback-group"><h4 className={tone}>{title}</h4>{items.length ? items.slice(0, 5).map((item) => <p key={item}><span />{item}</p>) : <p><span />No specific findings from the extracted text.</p>}</div>;
}
function SkillGroup({ title, items, tone }: { title: string; items: string[]; tone: string }) {
  return <div className="skill-group"><strong>{title}</strong><div className="compact-list">{items.length ? items.map((item) => <span className={`skill-tag ${tone}`} key={item}>{item}</span>) : <span className="muted small">None identified from the text.</span>}</div></div>;
}
function ErrorBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return <div className="error-banner" role="alert"><span>{message}</span><button className="icon-button" onClick={onDismiss} aria-label="Dismiss error"><X size={16} /></button></div>;
}