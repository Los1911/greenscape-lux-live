import React, { useEffect, useState } from 'react';
import { HelpCircle, CheckCircle2, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { GUIDES, guideStorageKey, shouldAutoShowGuide, stepsRemaining, type OnboardingGuide } from '@/lib/onboardingGuides';

/**
 * Optional step explainer popup.
 * Auto-opens once on first visit, then lives behind a "How this works" button.
 * Never blocks the form: Skip / X / Don't show again always available.
 */
export function StepGuide({ guideId, currentStep = 1 }: { guideId: OnboardingGuide['id']; currentStep?: number }) {
  const guide = GUIDES[guideId];
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (typeof window !== 'undefined' && shouldAutoShowGuide(guideId, window.localStorage)) {
      setIndex(Math.min(Math.max(currentStep - 1, 0), guide.steps.length - 1));
      setOpen(true);
    }
    // first mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dismissForever = () => {
    try { window.localStorage.setItem(guideStorageKey(guideId), '1'); } catch { /* private mode */ }
    setOpen(false);
  };

  const step = guide.steps[index];
  const remaining = stepsRemaining(guide, currentStep);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => { setIndex(Math.min(Math.max(currentStep - 1, 0), guide.steps.length - 1)); setOpen(true); }}
        className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
      >
        <HelpCircle className="w-4 h-4 mr-1.5" /> How this works
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-black/95 border-emerald-500/30 text-white max-w-md">
          <DialogHeader>
            <DialogTitle className="text-emerald-300">{guide.heading}</DialogTitle>
            <DialogDescription className="text-white/60">{guide.intro}</DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-1.5" aria-label={`Step ${index + 1} of ${guide.steps.length}`}>
            {guide.steps.map((s, i) => (
              <button
                key={s.title}
                type="button"
                aria-label={`Step ${i + 1}: ${s.title}`}
                onClick={() => setIndex(i)}
                className={`h-2 flex-1 rounded-full transition-colors ${i === index ? 'bg-emerald-400' : i < currentStep - 1 ? 'bg-emerald-700' : 'bg-white/15'}`}
              />
            ))}
          </div>
          <p className="text-xs text-white/50">
            Step {index + 1} of {guide.steps.length}
            {remaining > 0 ? ` — ${remaining} step${remaining === 1 ? '' : 's'} from done` : ' — last step'}
          </p>

          <div className="space-y-3">
            <h3 className="text-lg font-semibold">{step.title}</h3>
            <p className="text-sm text-white/80">{step.what}</p>
            <p className="text-sm text-white/60"><span className="text-emerald-300 font-medium">Why we ask: </span>{step.why}</p>
            <p className="text-sm flex items-start gap-2">
              <Lock className="w-4 h-4 mt-0.5 text-emerald-400 shrink-0" />
              <span><span className="text-emerald-300 font-medium">Unlocks: </span>{step.unlocks}</span>
            </p>
          </div>

          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={dismissForever} className="text-white/50 hover:text-white">
              Don&apos;t show again
            </Button>
            <div className="flex gap-2 ml-auto">
              <Button type="button" variant="outline" size="sm" disabled={index === 0} onClick={() => setIndex(index - 1)}>
                Back
              </Button>
              {index < guide.steps.length - 1 ? (
                <Button type="button" size="sm" onClick={() => setIndex(index + 1)} className="bg-emerald-500 text-black hover:bg-emerald-400">
                  Next step
                </Button>
              ) : (
                <Button type="button" size="sm" onClick={dismissForever} className="bg-emerald-500 text-black hover:bg-emerald-400">
                  <CheckCircle2 className="w-4 h-4 mr-1.5" /> Got it
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
