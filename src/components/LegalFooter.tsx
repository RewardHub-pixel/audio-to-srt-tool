import { useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';

type PolicyKey = 'terms' | 'privacy' | 'refund';

interface PolicyDocument {
  key: PolicyKey;
  label: string;
  title: string;
  body: string;
}

const LEGAL_POLICIES: Record<PolicyKey, PolicyDocument> = {
  terms: {
    key: 'terms',
    label: 'Terms of Service',
    title: 'Terms of Service',
    body: "Welcome to Audio to SRT Tool, operated by Jaff Ideas. By accessing or using our service, you agree to be bound by these Terms. Audio to SRT Tool provides automated audio transcription and subtitle (.SRT) generation for creators. You retain full ownership of all audio files you upload and subtitle files generated. You agree not to upload illegal, infringing, or harmful content. Services are provided 'as is' without warranties of any kind. We reserve the right to update features, pricing, or these terms at any time.",
  },
  privacy: {
    key: 'privacy',
    label: 'Privacy Policy',
    title: 'Privacy Policy',
    body: 'Jaff Ideas respects your privacy. When you use Audio to SRT Tool, we only collect your email address and basic transaction metadata required to deliver your service and manage billing. Payments are securely processed by our Merchant of Record, Creem.io; we do not store your credit card details. Uploaded audio files are processed strictly to generate your SRT subtitles and are automatically deleted from temporary processing servers shortly after completion. We never sell or share your personal data with third parties. Contact jojdigital@gmail.com for data inquiries.',
  },
  refund: {
    key: 'refund',
    label: 'Refund Policy',
    title: 'Refund Policy',
    body: 'Due to the digital and compute-intensive nature of instant audio-to-text transcription, all purchases of credits or subscriptions on Audio to SRT Tool are generally final once processing credits have been used. However, if you experience a technical failure where credits were deducted without generating an SRT file, or if you request a refund within 7 days of purchase with zero credits used, please email jojdigital@gmail.com with your order receipt and we will issue a full refund.',
  },
};

const POLICY_ORDER: PolicyKey[] = ['terms', 'privacy', 'refund'];

export function LegalFooter() {
  const [activePolicy, setActivePolicy] = useState<PolicyKey | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!activePolicy) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActivePolicy(null);
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activePolicy]);

  const currentPolicy = activePolicy ? LEGAL_POLICIES[activePolicy] : null;

  return (
    <>
      <footer className="mt-auto border-t border-white/[0.08] bg-[#121212]">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 py-6 text-xs text-neutral-400 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-col gap-1 sm:gap-1.5">
            <p className="text-neutral-300">
              &copy; 2026 Jaff Ideas. All rights reserved.
            </p>
            <p>
              Support:{' '}
              <a
                href="mailto:jojdigital@gmail.com"
                className="text-neutral-200 underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#FF8A47] hover:decoration-[#FF8A47]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] rounded-sm"
              >
                jojdigital@gmail.com
              </a>
            </p>
          </div>

          <nav
            aria-label="Legal policies"
            className="flex flex-wrap items-center gap-x-4 gap-y-1"
          >
            {POLICY_ORDER.map((key) => {
              const policy = LEGAL_POLICIES[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActivePolicy(key)}
                  className="inline-flex min-h-[44px] items-center text-xs font-medium text-neutral-300 underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#FF8A47] hover:decoration-[#FF8A47]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] rounded-sm whitespace-nowrap shrink-0"
                >
                  {policy.label}
                </button>
              );
            })}
          </nav>
        </div>
      </footer>

      {currentPolicy && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setActivePolicy(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#1E1E1E] p-5 shadow-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-3.5">
              <div>
                <h2
                  id={titleId}
                  className="text-lg font-semibold tracking-tight text-neutral-100"
                >
                  {currentPolicy.title}
                </h2>
                <p className="mt-0.5 text-xs text-neutral-400">
                  Audio to SRT Tool · Jaff Ideas
                </p>
              </div>

              <button
                type="button"
                onClick={() => setActivePolicy(null)}
                aria-label={`Close ${currentPolicy.title}`}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-[#161616] text-neutral-300 transition-colors hover:bg-[#262626] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="preview-scroll mt-4 max-h-[60vh] overflow-y-auto pr-1 text-sm leading-relaxed text-neutral-300">
              <p>{currentPolicy.body}</p>
            </div>

            <div className="mt-5 flex justify-end border-t border-white/[0.08] pt-4">
              <button
                type="button"
                onClick={() => setActivePolicy(null)}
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
