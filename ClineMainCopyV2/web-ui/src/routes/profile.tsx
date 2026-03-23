import { useAuth } from '@/contexts/auth-context';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { format } from 'date-fns';
import { User, Mail, Calendar, Building2 } from 'lucide-react';

export default function Profile() {
  const { user } = useAuth();

  if (!user) {
    return (
      <div className="min-h-screen p-8 bg-bg-3">
        <div className="max-w-2xl mx-auto">
          <p className="text-text-secondary">Loading profile...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-8 bg-bg-3">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <h1 className="text-3xl font-bold text-text-primary">Profile</h1>
          <p className="text-text-secondary mt-1">Manage your account information</p>
        </div>

        <Card className="bg-bg-2 border-border-primary">
          <CardHeader>
            <div className="flex items-center gap-4">
              <Avatar className="h-16 w-16">
                <AvatarFallback className="bg-brand-primary text-white text-lg">
                  {user.displayName?.[0] || user.email[0].toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div>
                <CardTitle className="text-xl">{user.displayName || 'User'}</CardTitle>
                <CardDescription>{user.email}</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4">
              <div className="flex items-center gap-3">
                <User className="h-4 w-4 text-text-tertiary" />
                <span className="text-sm text-text-secondary">User ID:</span>
                <span className="text-sm text-text-primary font-mono">{user.id}</span>
              </div>
              
              <div className="flex items-center gap-3">
                <Mail className="h-4 w-4 text-text-tertiary" />
                <span className="text-sm text-text-secondary">Email:</span>
                <span className="text-sm text-text-primary">{user.email}</span>
              </div>
              
              <div className="flex items-center gap-3">
                <Calendar className="h-4 w-4 text-text-tertiary" />
                <span className="text-sm text-text-secondary">Member since:</span>
                <span className="text-sm text-text-primary">
                  {format(new Date(user.createdAt), 'MMMM d, yyyy')}
                </span>
              </div>
            </div>

            {user.organizations && user.organizations.length > 0 && (
              <div className="pt-4 border-t border-border-primary">
                <h3 className="font-semibold text-text-primary mb-3 flex items-center gap-2">
                  <Building2 className="h-4 w-4" />
                  Organizations
                </h3>
                <div className="flex flex-wrap gap-2">
                  {user.organizations.map((org) => (
                    <Badge key={org.organizationId} variant="secondary">
                      {org.name}
                      {org.roles.includes('admin') && (
                        <span className="ml-1 text-xs">(Admin)</span>
                      )}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
