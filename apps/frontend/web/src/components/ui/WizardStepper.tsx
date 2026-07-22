'use client';

import { clsx } from 'clsx';

interface Step {
  title: string;
  description?: string;
  completed: boolean;
}

interface Props {
  steps: Step[];
  currentStep: number;
}

export function WizardStepper({ steps, currentStep }: Props) {
  return (
    <ol className="flex w-full flex-col gap-2 sm:flex-row">
      {steps.map((step, index) => {
        const isActive = index === currentStep;
        const isDone = step.completed || index < currentStep;
        return (
          <li key={step.title} className="flex flex-1 items-start gap-3">
            <div
              className={clsx(
                'flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold',
                isDone
                  ? 'bg-green-500 text-white'
                  : isActive
                    ? 'bg-brand-600 text-white ring-4 ring-brand-100 dark:ring-brand-900/40'
                    : 'bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
              )}
            >
              {isDone ? '✓' : index + 1}
            </div>
            <div className="min-w-0 pt-0.5">
              <p
                className={clsx(
                  'text-sm font-medium',
                  isActive
                    ? 'text-brand-600 dark:text-brand-400'
                    : isDone
                      ? 'text-gray-700 dark:text-gray-300'
                      : 'text-gray-400 dark:text-gray-500',
                )}
              >
                {step.title}
              </p>
              {step.description && (
                <p className="text-xs text-gray-400 dark:text-gray-500">{step.description}</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
