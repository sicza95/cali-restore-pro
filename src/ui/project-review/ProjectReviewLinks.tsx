import { For } from 'solid-js';
import type { Language } from '../account-access/types';
import { followLink, projectReviewHref } from '../router/routes';
import { estimateCopy } from '../../platform/estimates/copy';
import { reviewRoutes, routeControl, sidebarReviewControl } from '../reports/report-controls';
import type { ReviewRoute } from '../reports/report-controls';
import { Icon } from '../icon/Icon';
import type { IconName } from '../icon/types';
import './navigation.css';

const icons: Record<ReviewRoute, IconName> = {
  estimates: 'currency',
  reports: 'report',
  outputs: 'export',
};

export function ProjectReviewLinks(props: {
  project: string;
  language: Language;
  active?: ReviewRoute;
  sidebar?: boolean;
  rail?: boolean;
  navigate: (href: string) => void;
}) {
  const c = () => estimateCopy[props.language];
  return (
    <nav
      class={props.sidebar ? 'app-nav-links' : 'project-review-nav'}
      aria-label={props.sidebar ? c().sidebarRouteNav : c().routeNav}
    >
      <For each={reviewRoutes}>
        {(key) => (
          <a
            class={props.sidebar ? undefined : 'project-back'}
            data-control-id={props.sidebar ? sidebarReviewControl(key) : routeControl(key)}
            aria-label={props.sidebar ? c()[key] : undefined}
            title={props.rail ? c()[key] : undefined}
            aria-current={props.active === key ? 'page' : undefined}
            href={projectReviewHref(props.project, key)}
            onClick={(event) => followLink(event, props.navigate)}
          >
            <Icon name={icons[key]} size={18} />
            <span class={props.sidebar ? 'app-nav-label' : undefined}>{c()[key]}</span>
          </a>
        )}
      </For>
    </nav>
  );
}
