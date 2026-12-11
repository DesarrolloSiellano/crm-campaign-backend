export const CRM_MODULE_NAME = 'crmCampaign';

export interface CrmRoute {
  _id: string;
  name: string;
  path: string;
  initPath: string;
  icon: string;
  isActive: boolean;
  children?: CrmRoute[];
}

export interface CrmModule {
  _id: string;
  name: string;
  description: string;
  isActive: boolean;
  isSystemModule: boolean;
  routes: CrmRoute[];
}

const adminRoutes: CrmRoute[] = [
  {
    _id: 'crm-group-main',
    name: 'Opciones',
    path: '/pages',
    initPath: '',
    icon: '',
    isActive: true,
    children: [
      {
        _id: 'crm-dashboard',
        name: 'Dashboard',
        path: 'dashboard',
        initPath: '',
        icon: 'home',
        isActive: true,
      },
      {
        _id: 'crm-leaders',
        name: 'Líderes',
        path: 'leaders',
        initPath: '',
        icon: 'users',
        isActive: true,
      },
      {
        _id: 'crm-multilevel',
        name: 'Multinivel',
        path: 'multilevel',
        initPath: '',
        icon: 'address-book',
        isActive: true,
      },
      {
        _id: 'crm-campaigns',
        name: 'Campañas',
        path: 'campaigns',
        initPath: '',
        icon: 'flag',
        isActive: true,
      },
      {
        _id: 'crm-events',
        name: 'Eventos',
        path: 'events',
        initPath: '',
        icon: 'calendar',
        isActive: true,
      },
      {
        _id: 'crm-digital-card',
        name: 'Carnet digital',
        path: 'digital-card-config',
        initPath: '',
        icon: 'id-card',
        isActive: true,
      },
      {
        _id: 'crm-reports',
        name: 'Reportes',
        path: 'reports',
        initPath: '',
        icon: 'chart-bar',
        isActive: true,
      },
      {
        _id: 'crm-users',
        name: 'Usuarios',
        path: 'users',
        initPath: '',
        icon: 'user',
        isActive: true,
      },
    ],
  },
  {
    _id: 'crm-group-geo',
    name: 'Georeferencia',
    path: '/georeference',
    initPath: '',
    icon: 'map-marker',
    isActive: true,
    children: [
      {
        _id: 'crm-geo-leaders',
        name: 'Líderes',
        path: 'leaders',
        initPath: '',
        icon: 'map',
        isActive: true,
      },
      {
        _id: 'crm-geo-followers',
        name: 'Seguidores',
        path: 'followers',
        initPath: '',
        icon: 'map',
        isActive: true,
      },
    ],
  },
];

/** Rutas del staff operativo (sin reportes, carnet ni usuarios). */
const usrRoutes: CrmRoute[] = [
  {
    ...adminRoutes[0],
    children: adminRoutes[0].children?.filter((child) =>
      [
        'crm-dashboard',
        'crm-leaders',
        'crm-multilevel',
        'crm-campaigns',
        'crm-events',
      ].includes(child._id),
    ),
  },
  adminRoutes[1],
];

/** Rutas del líder: dashboard, multinivel y georreferencia de seguidores. */
const leaderRoutes: CrmRoute[] = [
  {
    _id: 'crm-group-main',
    name: 'Opciones',
    path: '/pages',
    initPath: '',
    icon: '',
    isActive: true,
    children: [
      {
        _id: 'crm-dashboard',
        name: 'Dashboard',
        path: 'dashboard',
        initPath: '',
        icon: 'home',
        isActive: true,
      },
      {
        _id: 'crm-multilevel',
        name: 'Multinivel',
        path: 'multilevel',
        initPath: '',
        icon: 'address-book',
        isActive: true,
      },
    ],
  },
  {
    _id: 'crm-group-geo',
    name: 'Georeferencia',
    path: '/georeference',
    initPath: '',
    icon: 'map-marker',
    isActive: true,
    children: [
      {
        _id: 'crm-geo-followers',
        name: 'Seguidores',
        path: 'followers',
        initPath: '',
        icon: 'map',
        isActive: true,
      },
    ],
  },
];

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export function buildCrmModule(roleCodes: string[]): CrmModule {
  const codes = new Set(
    (roleCodes || []).map((code) => String(code).toUpperCase()),
  );

  let routes: CrmRoute[];
  if (codes.has('ADM')) {
    routes = adminRoutes;
  } else if (codes.has('USR')) {
    routes = usrRoutes;
  } else {
    routes = leaderRoutes;
  }

  return {
    _id: 'local-crm-campaign',
    name: CRM_MODULE_NAME,
    description: 'Módulo de campañas, líderes y seguidores',
    isActive: true,
    isSystemModule: false,
    routes: clone(routes),
  };
}

export function buildCrmModulesForRoles(roleCodes: string[]): CrmModule[] {
  return [buildCrmModule(roleCodes)];
}
