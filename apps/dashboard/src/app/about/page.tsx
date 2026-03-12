'use client';

import {
  CodeBracketIcon,
  ShieldCheckIcon,
  RocketLaunchIcon,
  UsersIcon,
  HeartIcon,
  SparklesIcon
} from '@heroicons/react/24/outline';

export default function AboutPage() {
  const features = [
    {
      icon: CodeBracketIcon,
      title: 'AI-Powered Code Review',
      description: 'Our advanced AI analyzes your code to catch bugs early and ensure best practices are followed.'
    },
    {
      icon: ShieldCheckIcon,
      title: 'Quality Assurance',
      description: 'Maintain high code quality across fast-moving projects with automated validation.'
    },
    {
      icon: RocketLaunchIcon,
      title: 'Faster Development',
      description: 'Reduce review noise and resolve issues before committing code to speed up your workflow.'
    },
    {
      icon: UsersIcon,
      title: 'Team Collaboration',
      description: 'Help your team maintain consistent code standards and improve overall productivity.'
    },
    {
      icon: HeartIcon,
      title: 'Developer Experience',
      description: 'Built with developers in mind, our extension integrates seamlessly into your VS Code workflow.'
    },
    {
      icon: SparklesIcon,
      title: 'Continuous Improvement',
      description: 'Our AI learns and improves over time to provide better suggestions and catch more issues.'
    }
  ];

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold text-foreground">About Villa Code</h1>
        <p className="mt-2 text-lg text-muted-foreground">
          AI-powered code review for modern development teams
        </p>
      </div>

      <div className="mb-12 rounded-2xl border border-border bg-gradient-to-br from-background to-secondary/20 p-8">
        <h2 className="mb-4 text-xl font-semibold text-foreground">Our Mission</h2>
        <p className="text-muted-foreground leading-relaxed">
          Villa Code is a VS Code extension that automatically reviews code to catch bugs early 
          and ensure best practices are followed. We help developers reduce review noise and 
          maintain code quality across fast-moving projects. Our extension allows developers 
          to run self-reviews on local code changes and resolve issues before committing code.
        </p>
      </div>

      <div className="mb-12">
        <h2 className="mb-6 text-xl font-semibold text-foreground">What We Offer</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((feature) => {
            const Icon = feature.icon;
            return (
              <div
                key={feature.title}
                className="rounded-xl border border-border bg-background p-5 transition-all hover:border-foreground/20 hover:shadow-sm"
              >
                <div className="mb-3 inline-flex rounded-lg bg-secondary/50 p-2">
                  <Icon className="h-5 w-5 text-foreground" />
                </div>
                <h3 className="mb-1 font-semibold text-foreground">{feature.title}</h3>
                <p className="text-sm text-muted-foreground">{feature.description}</p>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-background p-6">
          <h2 className="mb-4 text-lg font-semibold text-foreground">Why Choose Villa Code?</h2>
          <ul className="space-y-3 text-sm text-muted-foreground">
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Real-time code analysis as you type</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Support for multiple programming languages</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Seamless VS Code integration</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Privacy-focused with local processing options</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Detailed validation reports and metrics</span>
            </li>
          </ul>
        </div>

        <div className="rounded-2xl border border-border bg-background p-6">
          <h2 className="mb-4 text-lg font-semibold text-foreground">Get in Touch</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Have questions or feedback? We&apos;d love to hear from you.
          </p>
          <div className="space-y-3">
            <div className="text-sm">
              <span className="font-medium text-foreground">Publisher:</span>{' '}
              <span className="text-muted-foreground">jomodes</span>
            </div>
            <div className="text-sm">
              <span className="font-medium text-foreground">Extension:</span>{' '}
              <span className="text-muted-foreground">Villa Code</span>
            </div>
            <div className="text-sm">
              <span className="font-medium text-foreground">Version:</span>{' '}
              <span className="text-muted-foreground">1.0.0</span>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-12 text-center">
        <p className="text-sm text-muted-foreground">
          Made with care for developers worldwide.
        </p>
      </div>
    </div>
  );
}
