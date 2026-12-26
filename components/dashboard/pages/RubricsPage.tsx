"use client";

import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Plus,
  CheckCircle2,
  HelpCircle,
  Edit3,
  AlertCircle,
  ClipboardList,
  Upload,
  Trash2,
  Loader2,
  Link,
  Link2Off,
} from 'lucide-react';
import type { Page } from '@/types';
import { rubricsApi, type Rubric } from '@/lib/api/rubrics';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';

interface Exam {
  id: string;
  title: string;
  courseCode?: string;
}

interface RubricPageProps {
  onNavigate: (page: Page, params?: Record<string, string>) => void;
}

export default function RubricPage({ onNavigate }: RubricPageProps) {
  const searchParams = useSearchParams();
  // Preselect when arriving from an exam's "Edit Rubric" action.
  const examIdParam = searchParams.get('examId');
  const [rubrics, setRubrics] = useState<Rubric[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingRubric, setDeletingRubric] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [unlinkingRubricId, setUnlinkingRubricId] = useState<string | null>(null);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkingRubric, setLinkingRubric] = useState<Rubric | null>(null);
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    isDestructive?: boolean;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    description: '',
    onConfirm: () => {},
  });

  useEffect(() => {
    fetchRubrics();
    fetchExams();
  }, []);

  const fetchRubrics = async () => {
    try {
      setLoading(true);
      setError(null);
      const result = await rubricsApi.getAll();
      if (result.success) {
        setRubrics(result.data || []);
      } else {
        setError(result.error || 'Failed to fetch rubrics');
      }
    } catch (err) {
      console.error('Error fetching rubrics:', err);
      setError('Failed to fetch rubrics');
    } finally {
      setLoading(false);
    }
  };

  const fetchExams = async () => {
    try {
      const response = await fetch('/api/exams');
      if (response.ok) {
        const data = await response.json();
        setExams(data.exams || []);
      }
    } catch (err) {
      console.error('Error fetching exams:', err);
    }
  };

  // When an examId is in the URL, show only that exam's rubric(s).
  const displayedRubrics = examIdParam
    ? rubrics.filter((r) => r.examId === examIdParam)
    : rubrics;
  const preselectedExam = examIdParam
    ? exams.find((e) => e.id === examIdParam)
    : undefined;

  const handleDelete = async (id: string) => {
    setConfirmState({
      isOpen: true,
      title: 'Delete Rubric',
      description: 'Are you sure you want to delete this rubric? This action cannot be undone.',
      isDestructive: true,
      onConfirm: async () => {
        try {
          setDeletingRubric(id);
          const result = await rubricsApi.delete(id);
          if (result.success) {
            setRubrics(rubrics.filter(r => r.id !== id));
            toast.success('Rubric deleted successfully');
          } else {
            setError(result.error || 'Failed to delete rubric');
            toast.error(result.error || 'Failed to delete rubric');
          }
        } catch {
          setError('An unexpected error occurred');
          toast.error('An unexpected error occurred');
        } finally {
          setDeletingRubric(null);
        }
      },
    });
  };

  const openLinkModal = (rubric: Rubric) => {
    setLinkingRubric(rubric);
    setSelectedExamId('');
    setShowLinkModal(true);
  };

  const handleLink = async () => {
    if (!linkingRubric || !selectedExamId || linking) return;

    try {
      setLinking(true);
      const response = await fetch(`/api/rubrics/${linkingRubric.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: selectedExamId, expectedVersion: linkingRubric.version }),
      });

      if (!response.ok) {
        throw new Error('Failed to link rubric to exam');
      }

      setShowLinkModal(false);
      setLinkingRubric(null);
      setSelectedExamId('');
      await fetchRubrics();
      toast.success('Rubric linked successfully');
    } catch {
      setError('Failed to link rubric to exam');
      toast.error('Failed to link rubric to exam');
    } finally {
      setLinking(false);
    }
  };

  const handleUnlink = async (rubricId: string, expectedVersion: number) => {
    setConfirmState({
      isOpen: true,
      title: 'Unlink Rubric',
      description: 'Unlink this rubric from the exam? It will become a template.',
      isDestructive: false,
      onConfirm: async () => {
        try {
          setUnlinkingRubricId(rubricId);
          const response = await fetch(`/api/rubrics/${rubricId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ examId: null, expectedVersion }),
          });

          if (!response.ok) {
            throw new Error('Failed to unlink rubric');
          }

           toast.success('Rubric unlinked successfully');
           await fetchRubrics();
         } catch {
           setError('Failed to unlink rubric');
           toast.error('Failed to unlink rubric');
         } finally {
          setUnlinkingRubricId(null);
        }
      },
    });
  };



  return (
    <div className="flex flex-col gap-6 p-6 max-w-4xl mx-auto w-full">
      {/* Error Display */}
      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-100 bg-red-50 p-4">
          <AlertCircle size={16} className="mt-0.5 shrink-0 text-red-500" />
          <div>
            <p className="text-xs font-semibold text-red-800">Error</p>
            <p className="text-xs text-red-600 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Preselected exam banner */}
      {examIdParam && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-teal-100 bg-teal-50 p-4">
          <p className="text-xs text-teal-700">
            Showing rubric{examIdParam && displayedRubrics.length !== 1 ? 's' : ''} for{' '}
            <span className="font-semibold">
              {preselectedExam
                ? `${preselectedExam.title}${preselectedExam.courseCode ? ` (${preselectedExam.courseCode})` : ''}`
                : 'this exam'}
            </span>
            {displayedRubrics.length === 0 && ' — no rubric linked yet.'}
          </p>
          <button
            onClick={() => onNavigate('rubrics')}
            className="shrink-0 rounded-lg border border-teal-200 bg-white px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-100/50 transition-colors"
          >
            Show all rubrics
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-800">Rubrics</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Manage your grading rubrics and marking schemes.
          </p>
        </div>
        <button
          data-tour="create-rubric"
          onClick={() => onNavigate('create-rubric')}
          className="flex items-center justify-center gap-2 rounded-lg bg-[#0f1f3d] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162b52] transition-colors"
        >
          <Plus size={14} />
          <span>Create Rubric</span>
        </button>
      </div>

      {/* Rubrics List */}
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 md:px-5 py-3.5">
            <div className="flex items-center gap-2">
              <ClipboardList size={14} className="text-slate-500" />
              <p className="text-sm font-semibold text-slate-800">Your Rubrics</p>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                {displayedRubrics.length} rubrics
              </span>
            </div>
            <button
              onClick={() => onNavigate('create-rubric')}
              className="flex items-center gap-2 rounded-lg bg-[#0f1f3d] px-4 py-2 text-sm font-medium text-white hover:bg-[#162b52] transition-colors"
            >
              <Plus size={14} />
              Create New
            </button>
          </div>

          {loading ? (
            <div className="divide-y divide-slate-50 px-5 py-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="py-4">
                  <Skeleton className="h-4 w-56 max-w-full" />
                  <Skeleton className="mt-2 h-3 w-80 max-w-full" />
                </div>
              ))}
            </div>
          ) : displayedRubrics.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 px-5">
              <ClipboardList size={40} className="text-slate-300 mb-3" />
              <p className="text-sm font-medium text-slate-600">No rubrics yet</p>
              <p className="text-xs text-slate-500 mt-1">Create your first rubric to get started</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-50">
              {displayedRubrics.map((rubric) => (
                <div key={rubric.id} className="px-5 py-4 hover:bg-slate-50 transition-colors cursor-pointer">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-semibold text-slate-800 truncate max-w-[200px] sm:max-w-none">{rubric.title}</h4>
                        {rubric.examId ? (
                          <span className="rounded-full bg-teal-50 px-2 py-1 text-xs font-semibold text-teal-700 ring-1 ring-teal-200">
                            Linked
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-200">
                            Template
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {rubric.exam?.courseCode || 'No course'} • {rubric.questions.length} questions • {rubric.totalMarks} marks
                      </p>
                      <p className="text-xs text-slate-400 mt-1">
                        Created {new Date(rubric.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 sm:ml-4">
                      {rubric.examId ? (
                        <button
                          onClick={() => handleUnlink(rubric.id, rubric.version)}
                          disabled={unlinkingRubricId === rubric.id}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 border border-slate-200 hover:bg-amber-50 hover:text-amber-600 disabled:opacity-50 transition-colors"
                          title="Unlink from Exam"
                        >
                          {unlinkingRubricId === rubric.id ? (
                            <Loader2 size={16} className="animate-spin" />
                          ) : (
                            <Link2Off size={16} />
                          )}
                        </button>
                      ) : (
                        <button
                          onClick={() => openLinkModal(rubric)}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 border border-slate-200 hover:bg-teal-50 hover:text-teal-700 transition-colors"
                          title="Link to Exam"
                        >
                          <Link size={16} />
                        </button>
                      )}
                      <button
                        onClick={() => onNavigate('create-rubric', { edit: rubric.id })}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 border border-slate-200 hover:bg-slate-100 hover:text-slate-600 transition-colors"
                        title="Edit"
                      >
                        <Edit3 size={16} />
                      </button>
                      <button
                        onClick={() => handleDelete(rubric.id)}
                        disabled={deletingRubric === rubric.id}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 border border-slate-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 transition-colors"
                        title="Delete"
                      >
                        {deletingRubric === rubric.id ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <Trash2 size={16} />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quick Start */}
      <div className="rounded-xl border border-teal-100 bg-teal-50 p-5">
        <div className="flex items-start gap-3">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-teal-500" />
          <div>
            <p className="text-sm font-semibold text-teal-800">Quick Start with AI</p>
            <p className="text-xs text-teal-600 mt-0.5">
              Upload your existing marking scheme document and let AI extract the rubric structure for you. Setup in under 2 minutes.
            </p>
            <button
              onClick={() => onNavigate('create-rubric')}
              className="flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700 transition-colors mt-3"
            >
              <Upload size={14} />
              Upload Document
            </button>
          </div>
        </div>
      </div>

      {/* Link to Exam Modal: shared Dialog so it gets the popover
          tokens, scrim, focus trap and Escape handling every other
          modal has, instead of a hand-rolled white overlay. */}
      <Dialog
        open={showLinkModal}
        onOpenChange={(open) => {
          if (!open) {
            setShowLinkModal(false);
            setLinkingRubric(null);
            setSelectedExamId('');
          }
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold">
              Link Rubric to Exam
            </DialogTitle>
            <DialogDescription className="sr-only">
              Choose the exam this rubric should be linked to.
            </DialogDescription>
          </DialogHeader>
          <div>
            <label
              htmlFor="link-rubric-exam"
              className="block text-sm font-medium text-popover-foreground mb-2"
            >
              Select Exam
            </label>
            <select
              id="link-rubric-exam"
              value={selectedExamId}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="w-full h-10 rounded-lg border border-input bg-muted/50 px-3 text-sm text-popover-foreground outline-none focus:border-teal-400 focus:bg-popover focus:ring-2 focus:ring-teal-100 transition-colors"
            >
              <option value="">Choose an exam...</option>
              {exams.map((exam) => (
                <option key={exam.id} value={exam.id}>
                  {exam.title} {exam.courseCode ? `(${exam.courseCode})` : ''}
                </option>
              ))}
            </select>
            {exams.length === 0 && (
              <p className="text-xs text-muted-foreground mt-2">No exams available. Create an exam first.</p>
            )}
          </div>
          <DialogFooter className="-mx-6 -mb-6 px-6">
            <button
              onClick={() => {
                setShowLinkModal(false);
                setLinkingRubric(null);
                setSelectedExamId('');
              }}
              className="flex-1 rounded-lg border border-border bg-popover px-4 py-2.5 text-sm font-medium text-popover-foreground hover:bg-accent transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleLink}
              disabled={!selectedExamId || linking}
              className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-[#0f1f3d] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162b52] dark:bg-[#0b3d36] dark:hover:bg-[#115e59] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {linking ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Link size={14} />
              )}
              {linking ? 'Linking…' : 'Link'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        description={confirmState.description}
        isDestructive={confirmState.isDestructive}
        onConfirm={confirmState.onConfirm}
        onClose={() => setConfirmState((prev) => ({ ...prev, isOpen: false }))}
      />

      {/* Info Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <HelpCircle size={16} className="mt-0.5 shrink-0 text-slate-500" />
        <div>
          <p className="text-xs font-semibold text-slate-800">How the rubric is used</p>
          <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
            The expected answers and key concepts are fed into the Sentence-BERT model for semantic similarity analysis.
            Similarity scores are computed per sub-part, weighted by the mark allocation defined here.
          </p>
        </div>
      </div>
    </div>
  );
}
