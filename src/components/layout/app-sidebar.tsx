import React from 'react';
import {
	Settings,
	Plus,
	Search,
	Bookmark,
	FolderGit2,
	Code2,
	Home,
} from 'lucide-react';
import {
	Sidebar,
	SidebarContent,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarMenu,
	SidebarMenuItem,
	SidebarMenuButton,
	SidebarSeparator,
	SidebarFooter,
	useSidebar,
} from '@/components/ui/sidebar';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useAuth } from '@/contexts/auth-context';
import { useNavigate } from 'react-router';
import { cn } from '@/lib/utils';
import {
	Tooltip,
	TooltipProvider,
	TooltipTrigger,
} from '@/components/ui/tooltip';
import { useAppsData } from '@/contexts/apps-data-context';

// Simple navigation items for Villa Code Reviewer
const navigationItems = [
	{ id: 'home', label: 'Home', icon: Home, path: '/' },
	{ id: 'repositories', label: 'Repositories', icon: FolderGit2, path: '/repositories' },
	{ id: 'review', label: 'Code Review', icon: Code2, path: '/review' },
];

export function AppSidebar() {
	const { user } = useAuth();
	const navigate = useNavigate();
	const [searchQuery, setSearchQuery] = React.useState('');
	const { state, setOpen } = useSidebar();
	const isCollapsed = state === 'collapsed';

	const { favoriteApps, allApps } = useAppsData();

	const isSearching = searchQuery.trim().length > 0;
	const searchResults = React.useMemo(() => {
		if (!searchQuery.trim()) return [];
		return allApps.filter((app) =>
			app.name?.toLowerCase().includes(searchQuery.toLowerCase().trim()),
		);
	}, [allApps, searchQuery]);

	if (!user) return null;

	return (
		<>
			<Sidebar
				collapsible="icon"
				className={cn(
					'bg-bg-2 transition-all duration-300 ease-in-out',
				)}
			>
				<SidebarContent className="mt-2">
					<SidebarGroup>
						<SidebarGroupContent>
							{location.pathname !== '/' && (
								<div
									className={cn(
										isCollapsed ? ' pr-2' : 'px-1',
									)}
								>
									<TooltipProvider delayDuration={0}>
										<Tooltip>
											<TooltipTrigger asChild>
												<button
													className={cn(
														'group flex w-full border-[0.5px] border-bg-2 items-center gap-2 font-medium hover:opacity-80 hover:cursor-pointer p-2 rounded-md cursor-hand text-text-secondary hover:text-text-primary',
														isCollapsed
															? 'justify-center bg-accent'
															: 'justify-start bg-accent',
													)}
													onClick={() => {
														if (!isCollapsed) {
															setOpen(false);
														}
														navigate('/');
													}}
												>
													<Plus className="h-4 w-4 text-neutral-50" />
													{!isCollapsed && (
														<span className="font-medium text-neutral-50">
															New Review
														</span>
													)}
												</button>
											</TooltipTrigger>
										</Tooltip>
									</TooltipProvider>
								</div>
							)}
						</SidebarGroupContent>
					</SidebarGroup>

					{!isCollapsed && (
						<ScrollArea className="flex-1 px-1 relative">
							<div className="absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-bg-2 to-transparent pointer-events-none z-10"></div>
							
							<SidebarGroup>
								<SidebarGroupContent>
									<div className="relative bg-bg-3 mb-4 mt-2">
										<Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" />
										<Input
											placeholder="Search favorites..."
											value={searchQuery}
											onChange={(e) =>
												setSearchQuery(e.target.value)
											}
											className="h-10 w-full pl-8 placeholder:text-primary/40"
										/>
									</div>
									<SidebarMenu>
										{isSearching ? (
											<>
												<SidebarMenuItem>
													<div className="px-2 py-1 text-xs text-text-tertiary">
														Found {searchResults.length} result{searchResults.length !== 1 ? 's' : ''}
													</div>
												</SidebarMenuItem>
												{searchResults.map((app) => (
													<SidebarMenuItem key={app.id} className="group/app-item">
														<SidebarMenuButton
															onClick={() => navigate(`/review/${app.id}`)}
															tooltip={app.name}
															className="cursor-pointer transition-opacity hover:opacity-75"
														>
															{!isCollapsed && (
																<span className="font-medium text-text-primary/80 truncate">
																	{app.name}
																</span>
															)}
														</SidebarMenuButton>
													</SidebarMenuItem>
												))}
											</>
										) : (
											<>
												{navigationItems.map((item) => (
													<SidebarMenuItem key={item.id}>
														<SidebarMenuButton
															onClick={() => navigate(item.path)}
															tooltip={item.label}
															className="hover:opacity-80 transition-opacity"
														>
															<item.icon className="h-4 w-4" />
															{!isCollapsed && (
																<span className="font-medium text-text-primary/80">
																	{item.label}
																</span>
															)}
														</SidebarMenuButton>
													</SidebarMenuItem>
												))}
											</>
										)}
									</SidebarMenu>
								</SidebarGroupContent>
							</SidebarGroup>

							{favoriteApps.length > 0 && !isSearching && (
								<>
									<SidebarSeparator />
									<SidebarGroup className='mt-4'>
										<SidebarGroupLabel
											className={cn(
												'flex items-center gap-2 text-md text-text-primary',
												isCollapsed && 'justify-center px-0',
											)}
										>
											{!isCollapsed && 'Bookmarked'}
											<Bookmark className="h-5 w-5 fill-yellow-500 text-yellow-500" />
										</SidebarGroupLabel>
										<SidebarGroupContent>
											<SidebarMenu>
												{favoriteApps.map((app) => (
													<SidebarMenuItem key={app.id} className="group/app-item">
														<SidebarMenuButton
															onClick={() => navigate(`/review/${app.id}`)}
															tooltip={app.name}
															className="cursor-pointer transition-opacity hover:opacity-75"
														>
															<Bookmark className="h-3 w-3 fill-yellow-500 text-yellow-500 flex-shrink-0" />
															{!isCollapsed && (
																<span className="font-medium text-text-primary/80 truncate">
																	{app.name}
																</span>
															)}
														</SidebarMenuButton>
													</SidebarMenuItem>
												))}
											</SidebarMenu>
										</SidebarGroupContent>
									</SidebarGroup>
								</>
								)}
							</ScrollArea>
						)}
					</SidebarContent>

					<SidebarFooter>
						{user && (
							<SidebarMenu>
								<SidebarMenuItem>
									<SidebarMenuButton
										onClick={() => navigate('/settings')}
										tooltip="Settings"
										className="group hover:opacity-80 hover:cursor-pointer hover:bg-bg-1/50 transition-all duration-200"
									>
										<Settings className="h-6 w-6 text-text-primary/60 group-hover:text-primary/80 transition-colors" />
										{!isCollapsed && (
											<span className="font-medium text-text-primary/80 group-hover:text-primary transition-colors">
												Settings
											</span>
										)}
									</SidebarMenuButton>
								</SidebarMenuItem>
							</SidebarMenu>
						)}
					</SidebarFooter>
				</Sidebar>
			</>
	);
}
