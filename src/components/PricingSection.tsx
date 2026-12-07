import { useEffect, useId, useState } from 'react';
import { Check, Sparkles, X } from 'lucide-react';

interface PricingSectionProps {
  proCredits: number;
  onSelectFreeStarter: () => void;
}

const FREE_FEATURES = [
  'Standard audio-to-SRT conversion for short clips',
  'Instant .SRT download',
  'Browser-based processing',
];

const PRO_FEATURES = [
  '100 transcription credits',
  'Long-form YouTube/TikTok audio support',
  'Priority speed',
  'Batch SRT export',
];

export function PricingSection({
  proCredits,
  onSelectFreeStarter,
}: PricingSectionProps) {
  const [isEarlyAccessOpen, setIsEarlyAccessOpen] = useState(false);
  const modalTitleId = useId();

  useEffect(() => {
    if (!isEarlyAccessOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsEarlyAccessOpen(false);
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isEarlyAccessOpen]);

  return (
    <>
      <section aria-labelledby="pricing-heading" className="mt-10 sm:mt-12">
        <div className="mb-5">
          <h2
            id="pricing-heading"
            className="text-xl font-bold tracking-tight text-neutral-100 sm:text-2xl text-balance"
          >
            Pricing
          </h2>
          <p className="mt-1 text-sm text-neutral-400">
            Start free on short voiceovers, or unlock 100 Pro Credits with a one-time pack.
          </p>
        </div>

        <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2">
          {/* Card 1: Free Starter */}
          <div className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#1E1E1E] p-5 sm:p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-neutral-100">
                  Free Starter
                </h3>
              </div>

              <div className="mt-3 flex items-baseline gap-1.5">
                <span className="text-3xl font-bold tracking-tight text-neutral-100 tabular-nums">
                  $0
                </span>
                <span className="text-xs text-neutral-400">forever</span>
              </div>

              <ul className="mt-5 flex flex-col gap-2.5 text-sm text-neutral-300">
                {FREE_FEATURES.map((feature) => (
                  <li key={feature} className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400"
                      aria-hidden="true"
                    />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-6 pt-2">
              <button
                type="button"
                onClick={onSelectFreeStarter}
                disabled={proCredits === 0}
                className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-white/15 bg-[#161616] px-4 py-3 text-sm font-semibold text-neutral-200 transition-colors hover:bg-[#242424] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] disabled:cursor-default disabled:border-white/10 disabled:bg-[#161616]/70 disabled:text-neutral-400 whitespace-nowrap"
              >
                Current Plan
              </button>
            </div>
          </div>

          {/* Card 2: Pro Credit Pack — 100 Credits */}
          <div className="relative flex flex-col justify-between rounded-2xl border border-[#E65100]/70 bg-[#1E1E1E] p-5 sm:p-6">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-neutral-100">
                  Pro Credit Pack — 100 Credits
                </h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#E65100]/20 px-2.5 py-0.5 text-xs font-semibold text-[#FF8A47] whitespace-nowrap shrink-0">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  <span>Most Popular</span>
                </span>
              </div>

              <div className="mt-3 flex items-baseline gap-1.5">
                <span className="text-3xl font-bold tracking-tight text-neutral-100 tabular-nums">
                  $9
                </span>
                <span className="text-xs text-neutral-400">one-time</span>
              </div>

              <ul className="mt-5 flex flex-col gap-2.5 text-sm text-neutral-200">
                {PRO_FEATURES.map((feature) => (
                  <li key={feature} className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#FF8A47]"
                      aria-hidden="true"
                    />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-6 pt-2">
              <button
                type="button"
                onClick={() => setIsEarlyAccessOpen(true)}
                className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#E65100] px-4 py-3 text-sm font-semibold text-white transition-all hover:bg-[#F45D01] active:scale-[0.99] active:bg-[#CC4700] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8A47] focus-visible:ring-offset-2 focus-visible:ring-offset-[#1E1E1E] whitespace-nowrap"
              >
                Buy 100 Credits ($9)
              </button>
            </div>
          </div>
        </div>
      </section>

      {isEarlyAccessOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={modalTitleId}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setIsEarlyAccessOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1E1E1E] p-5 shadow-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-3.5">
              <div>
                <h3
                  id={modalTitleId}
                  className="text-lg font-semibold tracking-tight text-neutral-100"
                >
                  Pro Credit Pack
                </h3>
                <p className="mt-0.5 text-xs text-neutral-400">
                  Audio to SRT Tool · Early Access
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsEarlyAccessOpen(false)}
                aria-label="Close Pro Credit Pack modal"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-[#161616] text-neutral-300 transition-colors hover:bg-[#262626] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 text-sm leading-relaxed text-neutral-200">
              <p>
                Pro Credit Packs ($9 for 100 Credits) are launching soon! Email{' '}
                <a
                  href="mailto:jojdigital@gmail.com"
                  className="font-medium text-[#FF8A47] underline decoration-[#FF8A47]/40 underline-offset-4 hover:text-[#FFA975]"
                >
                  jojdigital@gmail.com
                </a>{' '}
                for early access.
              </p>
            </div>

            <div className="mt-5 flex justify-end border-t border-white/[0.08] pt-4">
              <button
                type="button"
                onClick={() => setIsEarlyAccessOpen(false)}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#E65100] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F45D01] active:bg-[#CC4700] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8A47] whitespace-nowrap"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
