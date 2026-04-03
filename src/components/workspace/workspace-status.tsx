import { Loader2, CheckCircle, XCircle, PauseCircle, AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { WorkspaceStatus } from '@/lib/api-client';

interface WorkspaceStatusIndicatorProps {
  status: WorkspaceStatus;
  className?: string;
  showLabel?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

const statusConfig: Record<WorkspaceStatus, {
  icon: typeof Loader2;
  color: string;
  bgColor: string;
  label: string;
  animate?: boolean;
}> = {
  starting: {
    icon: Loader2,
    color: 'text-yellow-500',
    bgColor: 'bg-yellow-500/10',
    label: 'Starting',
    animate: true,
  },
  running: {
    icon: CheckCircle,
    color: 'text-green-500',
    bgColor: 'bg-green-500/10',
    label: 'Running',
  },
  stopped: {
    icon: PauseCircle,
    color: 'text-gray-500',
    bgColor: 'bg-gray-500/10',
    label: 'Stopped',
  },
  error: {
    icon: XCircle,
    color: 'text-red-500',
    bgColor: 'bg-red-500/10',
    label: 'Error',
  },
  terminating: {
    icon: AlertCircle,
    color: 'text-orange-500',
    bgColor: 'bg-orange-500/10',
    label: 'Stopping',
  },
  deleting: {
    icon: AlertCircle,
    color: 'text-red-400',
    bgColor: 'bg-red-400/10',
    label: 'Deleting',
  },
};

export function WorkspaceStatusIndicator({
  status,
  className,
  showLabel = false,
  size = 'md',
}: WorkspaceStatusIndicatorProps) {
  const config = statusConfig[status] || statusConfig.stopped;
  const Icon = config.icon;

  const sizeClasses = {
    sm: 'w-3 h-3',
    md: 'w-4 h-4',
    lg: 'w-5 h-5',
  };

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div className={cn('rounded-full p-1', config.bgColor)}>
        <Icon 
          className={cn(
            sizeClasses[size],
            config.color,
            config.animate && 'animate-spin'
          )} 
        />
      </div>
      {showLabel && (
        <span className={cn('text-sm font-medium', config.color)}>
          {config.label}
        </span>
      )}
    </div>
  );
}

export function getStatusLabel(status: WorkspaceStatus): string {
  return statusConfig[status]?.label || status;
}

export function isActiveStatus(status: WorkspaceStatus): boolean {
  return status === 'running' || status === 'starting';
}
