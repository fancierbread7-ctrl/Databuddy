"use client";

import { GATED_FEATURES } from "@databuddy/shared/types/features";
import { FlagIcon } from "@phosphor-icons/react/dist/ssr/Flag";
import {
	CaretDownIcon,
	CaretRightIcon,
	FolderIcon,
	FolderOpenIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { ErrorBoundary } from "@/components/error-boundary";
import { FeatureGate } from "@/components/feature-gate";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { orpc } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { isFlagSheetOpenAtom } from "@/stores/jotai/flagsAtoms";
import { FlagSheet } from "./_components/flag-sheet";
import { FlagsList, FlagsListSkeleton } from "./_components/flags-list";
import type { Flag, TargetGroup } from "./_components/types";

interface FolderGroup {
	name: string;
	path: string;
	flags: Flag[];
	subfolders: Map<string, FolderGroup>;
}

function buildFolderTree(flags: Flag[]): {
	rootFlags: Flag[];
	folders: Map<string, FolderGroup>;
} {
	const rootFlags: Flag[] = [];
	const folders = new Map<string, FolderGroup>();

	for (const flag of flags) {
		if (!flag.folder) {
			rootFlags.push(flag);
			continue;
		}

		const parts = flag.folder.split("/").filter(Boolean);
		let currentLevel = folders;
		let currentPath = "";

		for (let i = 0; i < parts.length; i++) {
			const part = parts[i];
			currentPath = currentPath ? `${currentPath}/${part}` : part;

			if (!currentLevel.has(part)) {
				currentLevel.set(part, {
					name: part,
					path: currentPath,
					flags: [],
					subfolders: new Map(),
				});
			}

			const folder = currentLevel.get(part)!;
			if (i === parts.length - 1) {
				folder.flags.push(flag);
			} else {
				currentLevel = folder.subfolders;
			}
		}
	}

	return { rootFlags, folders };
}

function FolderSection({
	folder,
	groups,
	onEdit,
	onDelete,
	depth = 0,
}: {
	folder: FolderGroup;
	groups: Map<string, TargetGroup[]>;
	onEdit: (flag: Flag) => void;
	onDelete: (flagId: string) => void;
	depth?: number;
}) {
	const [isExpanded, setIsExpanded] = useState(true);
	const totalFlags =
		folder.flags.length +
		Array.from(folder.subfolders.values()).reduce(
			(sum, sf) => sum + sf.flags.length,
			0
		);

	return (
		<div className={cn(depth > 0 && "ml-4")}>
			<button
				className="flex w-full items-center gap-2 px-4 py-2 text-left transition-colors hover:bg-accent/50"
				onClick={() => setIsExpanded(!isExpanded)}
				type="button"
			>
				{isExpanded ? (
					<CaretDownIcon className="size-4 text-muted-foreground" />
				) : (
					<CaretRightIcon className="size-4 text-muted-foreground" />
				)}
				{isExpanded ? (
					<FolderOpenIcon
						className="size-4 text-amber-500"
						weight="duotone"
					/>
				) : (
					<FolderIcon className="size-4 text-amber-500" weight="duotone" />
				)}
				<span className="font-medium text-sm">{folder.name}</span>
				<span className="text-muted-foreground text-xs">
					({totalFlags} {totalFlags === 1 ? "flag" : "flags"})
				</span>
			</button>
			{isExpanded && (
				<div className="border-l border-border/50 ml-6">
					{Array.from(folder.subfolders.values()).map((subfolder) => (
						<FolderSection
							depth={depth + 1}
							folder={subfolder}
							groups={groups}
							key={subfolder.path}
							onDelete={onDelete}
							onEdit={onEdit}
						/>
					))}
					{folder.flags.length > 0 && (
						<FlagsList
							flags={folder.flags}
							groups={groups}
							onDelete={onDelete}
							onEdit={onEdit}
						/>
					)}
				</div>
			)}
		</div>
	);
}

export default function FlagsPage() {
	const { id } = useParams();
	const websiteId = id as string;
	const queryClient = useQueryClient();
	const [isFlagSheetOpen, setIsFlagSheetOpen] = useAtom(isFlagSheetOpenAtom);
	const [editingFlag, setEditingFlag] = useState<Flag | null>(null);
	const [flagToDelete, setFlagToDelete] = useState<Flag | null>(null);

	const { data: flags, isLoading: flagsLoading } = useQuery({
		...orpc.flags.list.queryOptions({ input: { websiteId } }),
	});

	const activeFlags = useMemo(
		() => flags?.filter((f) => f.status !== "archived") ?? [],
		[flags]
	);

	const { rootFlags, folders } = useMemo(
		() => buildFolderTree(activeFlags as Flag[]),
		[activeFlags]
	);

	const hasFolders = folders.size > 0;

	const groupsMap = useMemo(() => {
		const map = new Map<string, TargetGroup[]>();
		for (const flag of activeFlags) {
			if (
				Array.isArray(flag.targetGroups) &&
				flag.targetGroups.length > 0 &&
				typeof flag.targetGroups[0] === "object"
			) {
				map.set(flag.id as string, flag.targetGroups as TargetGroup[]);
			} else {
				map.set(flag.id as string, []);
			}
		}
		return map;
	}, [activeFlags]);

	const deleteFlagMutation = useMutation({
		...orpc.flags.delete.mutationOptions(),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: orpc.flags.list.key({ input: { websiteId } }),
			});
		},
	});

	const handleCreateFlag = () => {
		setEditingFlag(null);
		setIsFlagSheetOpen(true);
	};

	const handleEditFlag = (flag: Flag) => {
		setEditingFlag(flag);
		setIsFlagSheetOpen(true);
	};

	const handleDeleteFlagRequest = (flagId: string) => {
		const flag = flags?.find((f) => f.id === flagId);
		if (flag) {
			setFlagToDelete(flag as Flag);
		}
	};

	const handleConfirmDelete = async () => {
		if (flagToDelete) {
			await deleteFlagMutation.mutateAsync({ id: flagToDelete.id });
			setFlagToDelete(null);
		}
	};

	const handleFlagSheetClose = () => {
		setIsFlagSheetOpen(false);
		setEditingFlag(null);
	};

	return (
		<FeatureGate feature={GATED_FEATURES.FEATURE_FLAGS}>
			<ErrorBoundary>
				<div className="h-full overflow-y-auto">
					<Suspense fallback={<FlagsListSkeleton />}>
						{flagsLoading ? (
							<FlagsListSkeleton />
						) : activeFlags.length === 0 ? (
							<div className="flex flex-1 items-center justify-center py-16">
								<EmptyState
									action={{
										label: "Create Your First Flag",
										onClick: handleCreateFlag,
									}}
									description="Create your first feature flag to start controlling feature rollouts and A/B testing across your application."
									icon={<FlagIcon weight="duotone" />}
									title="No feature flags yet"
									variant="minimal"
								/>
							</div>
						) : hasFolders ? (
							<div>
								{Array.from(folders.values()).map((folder) => (
									<FolderSection
										folder={folder}
										groups={groupsMap}
										key={folder.path}
										onDelete={handleDeleteFlagRequest}
										onEdit={handleEditFlag}
									/>
								))}
								{rootFlags.length > 0 && (
									<div>
										<div className="flex items-center gap-2 px-4 py-2">
											<span className="font-medium text-muted-foreground text-xs uppercase tracking-wider">
												Uncategorized
											</span>
										</div>
										<FlagsList
											flags={rootFlags}
											groups={groupsMap}
											onDelete={handleDeleteFlagRequest}
											onEdit={handleEditFlag}
										/>
									</div>
								)}
							</div>
						) : (
							<FlagsList
								flags={activeFlags as Flag[]}
								groups={groupsMap}
								onDelete={handleDeleteFlagRequest}
								onEdit={handleEditFlag}
							/>
						)}
					</Suspense>

					{isFlagSheetOpen && (
						<Suspense fallback={null}>
							<FlagSheet
								flag={editingFlag}
								isOpen={isFlagSheetOpen}
								onCloseAction={handleFlagSheetClose}
								websiteId={websiteId}
							/>
						</Suspense>
					)}

					<DeleteDialog
						isDeleting={deleteFlagMutation.isPending}
						isOpen={flagToDelete !== null}
						itemName={flagToDelete?.name || flagToDelete?.key}
						onClose={() => setFlagToDelete(null)}
						onConfirm={handleConfirmDelete}
						title="Delete Feature Flag"
					/>
				</div>
			</ErrorBoundary>
		</FeatureGate>
	);
}
