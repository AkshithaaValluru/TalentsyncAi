export type ResumeTemplate = {
  id: string;
  name: string;
  category: string;
  layout: string;
  accent: string;
  paper: string;
  font: 'helvetica' | 'times' | 'courier';
  ats: 'High' | 'Good' | 'Visual';
  description: string;
};

export const resumeTemplates: ResumeTemplate[] = [
  { id: 'northstar', name: 'Northstar', category: 'Minimalist', layout: 'classic', accent: '#384c6b', paper: '#ffffff', font: 'helvetica', ats: 'High', description: 'Quiet hierarchy with a focused single-column flow.' },
  { id: 'meridian', name: 'Meridian', category: 'Corporate', layout: 'left-rail', accent: '#176a70', paper: '#ffffff', font: 'helvetica', ats: 'Good', description: 'A crisp information rail paired with readable content.' },
  { id: 'orbit', name: 'Orbit', category: 'Modern', layout: 'banner', accent: '#6558e8', paper: '#ffffff', font: 'helvetica', ats: 'High', description: 'Bold top band and clear role-first introduction.' },
  { id: 'atelier', name: 'Atelier', category: 'Creative', layout: 'editorial', accent: '#b05545', paper: '#fffaf3', font: 'times', ats: 'Visual', description: 'Editorial serif typography with generous white space.' },
  { id: 'plainview', name: 'Plainview', category: 'ATS-Friendly', layout: 'compact', accent: '#313a4b', paper: '#ffffff', font: 'courier', ats: 'High', description: 'Simple monospaced structure designed for easy scanning.' },
  { id: 'firstlight', name: 'Firstlight', category: 'Student', layout: 'centered', accent: '#4578a9', paper: '#ffffff', font: 'helvetica', ats: 'Good', description: 'Education and projects lead for academic profiles.' },
  { id: 'launchpad', name: 'Launchpad', category: 'Fresher', layout: 'timeline', accent: '#547a62', paper: '#ffffff', font: 'helvetica', ats: 'Good', description: 'A guided timeline that brings projects forward.' },
  { id: 'apprentice', name: 'Apprentice', category: 'Internship', layout: 'clean', accent: '#9a6d32', paper: '#fffdf8', font: 'times', ats: 'High', description: 'A restrained layout for early-career applications.' },
  { id: 'stack', name: 'Stack', category: 'Software Developer', layout: 'mono', accent: '#326f91', paper: '#f9fbfc', font: 'courier', ats: 'High', description: 'Technical sections with a subtle developer-inspired rhythm.' },
  { id: 'vector', name: 'Vector', category: 'AI & Data Science', layout: 'geometric', accent: '#6d56bb', paper: '#ffffff', font: 'helvetica', ats: 'Good', description: 'Structured project and technical-skill emphasis.' },
  { id: 'foundry', name: 'Foundry', category: 'Engineering', layout: 'formal', accent: '#475c70', paper: '#ffffff', font: 'helvetica', ats: 'High', description: 'Precise section rules and concise technical presentation.' },
  { id: 'summit', name: 'Summit', category: 'Executive', layout: 'executive', accent: '#182b47', paper: '#ffffff', font: 'times', ats: 'Good', description: 'Confident summary-led format for leadership experience.' },
  { id: 'duet', name: 'Duet', category: 'Two-Column', layout: 'split', accent: '#345d7e', paper: '#ffffff', font: 'helvetica', ats: 'Visual', description: 'A balanced two-column canvas with a compact profile rail.' },
  { id: 'elegy', name: 'Elegy', category: 'Elegant', layout: 'serif', accent: '#775969', paper: '#fffdfd', font: 'times', ats: 'Good', description: 'A classic serif style with fine-line section dividers.' },
  { id: 'citrus', name: 'Citrus', category: 'Colorful', layout: 'accent-bar', accent: '#bd6c30', paper: '#ffffff', font: 'helvetica', ats: 'Good', description: 'A warm accent edge adds energy without overwhelming content.' },
  { id: 'blueprint', name: 'Blueprint', category: 'Professional', layout: 'timeline', accent: '#3855a0', paper: '#ffffff', font: 'helvetica', ats: 'High', description: 'Role history arranged as a clear professional timeline.' },
  { id: 'fieldnotes', name: 'Fieldnotes', category: 'Minimalist', layout: 'academic', accent: '#5d7358', paper: '#fbfaf5', font: 'times', ats: 'Good', description: 'A research-friendly layout for publications and projects.' },
  { id: 'signal', name: 'Signal', category: 'Modern', layout: 'card-grid', accent: '#9b506d', paper: '#ffffff', font: 'helvetica', ats: 'Visual', description: 'Short sections presented as tidy, modular content blocks.' },
  { id: 'monogram', name: 'Monogram', category: 'Corporate', layout: 'initial', accent: '#3e5e68', paper: '#ffffff', font: 'times', ats: 'Good', description: 'A distinctive initial mark and polished editorial header.' },
  { id: 'canvas', name: 'Canvas', category: 'Creative', layout: 'color-block', accent: '#5952bb', paper: '#fbfaff', font: 'helvetica', ats: 'Visual', description: 'An expressive color block balanced with a clean text column.' },
];

export const templateCategories = ['All', ...Array.from(new Set(resumeTemplates.map((template) => template.category)))];
