import type { ReactNode } from 'react';

function Icon({ size = 16, fill = 'none', children }: { size?: number; fill?: string; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const ListIcon = () => <Icon><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></Icon>;
export const GridIcon = () => (
  <Icon><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></Icon>
);
export const TableIcon = () => (
  <Icon><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M3 10h18M3 15h18M9 4v16" /></Icon>
);
export const CompactIcon = () => (
  <Icon><rect x="3" y="3" width="18" height="5" rx="1" /><rect x="3" y="9.5" width="18" height="5" rx="1" /><rect x="3" y="16" width="18" height="5" rx="1" /></Icon>
);
export const ExpandIcon = () => <Icon><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></Icon>;
export const SlidersIcon = () => (
  <Icon><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></Icon>
);
export const ChevronLeftIcon = () => <Icon size={22}><path d="M15 6l-6 6 6 6" /></Icon>;
export const ChevronRightIcon = () => <Icon size={22}><path d="M9 6l6 6-6 6" /></Icon>;
export const FolderIcon = () => <Icon size={18}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Icon>;
export const LockIcon = () => <Icon size={11}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Icon>;
export const StarIcon = ({ filled }: { filled: boolean }) => (
  <Icon size={18} fill={filled ? 'currentColor' : 'none'}><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" /></Icon>
);
export const PinIcon = ({ filled }: { filled: boolean }) => (
  <Icon fill={filled ? 'currentColor' : 'none'}>
    <path d="M12 17v5" />
    <path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V17h14v-1.8a2 2 0 0 0-1.1-1.7l-1.8-.9A2 2 0 0 1 15 10.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
  </Icon>
);
export const PlusIcon = () => <Icon size={15}><path d="M12 5v14M5 12h14" /></Icon>;
export const ChevronDownIcon = () => <Icon size={12}><path d="M6 9l6 6 6-6" /></Icon>;
export const UploadIcon = () => <Icon size={15}><path d="M12 16V4M7 9l5-5 5 5M4 20h16" /></Icon>;
export const PenIcon = () => <Icon><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></Icon>;
export const UserIcon = () => <Icon><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Icon>;
export const GroupIcon = () => (
  <Icon><circle cx="9" cy="8" r="3.5" /><path d="M2 20a7 7 0 0 1 14 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 13.5a7 7 0 0 1 4 6.5" /></Icon>
);
export const MenuIcon = () => <Icon size={20}><path d="M4 6h16M4 12h16M4 18h16" /></Icon>;
export const SearchIcon = () => <Icon size={20}><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></Icon>;
export const InfoIcon = () => <Icon size={18}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></Icon>;
export const CameraIcon = () => <Icon size={20}><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></Icon>;
export const ImageIcon = () => <Icon size={20}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></Icon>;
export const FileIcon = () => <Icon size={20}><path d="M14 3H6v18h12V7z" /><path d="M14 3v4h4" /></Icon>;
export const DownloadIcon = () => <Icon size={20}><path d="M12 4v12M7 11l5 5 5-5M4 20h16" /></Icon>;
export const BackIcon = () => <Icon size={22}><path d="M15 6l-6 6 6 6" /></Icon>;
export const FilterIcon = () => <Icon size={16}><path d="M4 6h16M7 12h10M10 18h4" /></Icon>;
export const CheckIcon = () => <Icon><path d="M5 12.5l4.5 4.5L19 7.5" /></Icon>;
export const CrossIcon = () => <Icon><path d="M6 6l12 12M18 6L6 18" /></Icon>;
export const ClockIcon = () => <Icon><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon>;
export const WarningIcon = () => <Icon><path d="M12 3l10 18H2z" /><path d="M12 10v4M12 17.5h.01" /></Icon>;
export const FlagIcon = () => <Icon><path d="M5 21V4M5 4h12l-2 4 2 4H5" /></Icon>;
/** A bolt, filled for rules of the folder's own; an arrow from above at its left for inherited ones. */
export const RuleIcon = ({ own, inherited }: { own: boolean; inherited: boolean }) => (
  <Icon>
    <path d="M15 2L7 13h6l-1 9 8-12h-6z" fill={own ? 'currentColor' : 'none'} />
    {inherited && <path d="M3 3v8M1 9l2 2 2-2" />}
  </Icon>
);
export const DotIcon = () => <Icon fill="currentColor"><circle cx="12" cy="12" r="6" /></Icon>;
