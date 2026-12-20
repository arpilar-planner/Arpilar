export type CateringMenuModality = 'formal' | 'cocktail';
export type CateringMenuVendorKey = 'madero' | 'meet' | 'pepi';

export interface CateringMenuItem {
  id: string;
  title?: string;
  description: string;
}

export interface CateringMenuSection {
  id: string;
  title: string;
  subtitle?: string;
  note?: string;
  groupTitle?: string;
  selectableAsGroup?: boolean;
  groupSelectionId?: string;
  singleSelect?: boolean;
  items: CateringMenuItem[];
}

export interface CateringMenuDefinition {
  vendorKey: CateringMenuVendorKey;
  vendorLabel: string;
  singleMenu: boolean;
  modalityLabel?: string;
  sections: CateringMenuSection[];
}

export function detectCateringMenuVendorKey(
  vendorId?: string | null,
  vendorName?: string | null
): CateringMenuVendorKey | null {
  const id = (vendorId || '').toLowerCase();
  const name = (vendorName || '').toLowerCase();
  if (id === 'vendor_cat_madero' || name.includes('madero')) return 'madero';
  if (id === 'vendor_cat_meet' || /\bmeet\b/i.test(vendorName || '')) return 'meet';
  if (id.includes('pepi') || name.includes('pepi')) return 'pepi';
  return null;
}

const MADERO_STATIONS: CateringMenuItem[] = [
  {
    id: 'madero_est_campo_huerta',
    title: 'DE CAMPO & HUERTA',
    description:
      'Quesos, fiambres y vegetales en distintas formas de cocción. Tortilla de papas y tarta de espinaca. Ensaladas individuales: Caesar, Coleslaw, Rúcula & queso azul y capresse.',
  },
  {
    id: 'madero_est_italian_pasta',
    title: 'ITALIAN PASTA',
    description:
      'Ñoquis de papa con crema de puerros. Ravioles de espinaca y ricota con fondue de tomates, albahaca y queso semi duro.',
  },
  {
    id: 'madero_est_argentina',
    title: 'ARGENTINA',
    description:
      'Ternera horneada por 10 horas a baja temperatura. Acompañado con panes artesanales y salsas varias.',
  },
  {
    id: 'madero_est_mexicana',
    title: 'MEXICANA',
    description:
      'Tacos de res y pollo, acompañados de porotos negros estilo Oaxaca, guacamole con nachos, crema de queso cheddar fundido y pico de gallo.',
  },
  {
    id: 'madero_est_milamores',
    title: 'MILAMORES',
    description:
      'Sándwich de milanesa de pollo y ternera acompañado con aderezos y toppings en pan de brioche.',
  },
  {
    id: 'madero_est_oriental',
    title: 'ORIENTAL',
    description:
      'Lomo en tiras salteado en wok con cebolla morada, tomates frescos y champiñones, y brotes de soja.',
  },
  {
    id: 'madero_est_mediterranea',
    title: 'MEDITERRANEA',
    description: 'Frituras de mar, variedad de tapas estilo mediterráneo. Acompañado por dips.',
  },
  {
    id: 'madero_est_corral',
    title: 'DE CORRAL',
    description: 'Pernil de cerdo asado con costra de mostaza, aderezos y panes artesanales.',
  },
  {
    id: 'madero_est_serrana',
    title: 'SERRANA & CHEESE',
    description:
      'Pata de jamón crudo serrano, fileteada, acompañado por una horma de queso brie y panes artesanales.',
  },
  {
    id: 'madero_est_porteno',
    title: 'PORTEÑO DE LEY',
    description:
      'Tradicional revuelto gramajo con jamón horneado. Acompañados con tostadas de panes artesanales.',
  },
];

const MADERO_ESTACIONES_ADICIONALES: CateringMenuItem[] = [
  { id: 'madero_adic_carro', description: 'Carro Madero' },
  { id: 'madero_adic_fish', description: 'Fish Table & Demo Cook' },
  { id: 'madero_adic_sushi', description: 'Isla de sushi' },
];

const MADERO_BOCADITOS_CALIENTES: CateringMenuItem[] = [
  { id: 'madero_cal_molleja', description: 'Molleja caramelizada con cítricos.' },
  { id: 'madero_cal_barquillo', description: 'Barquillo de espinaca y ricota.' },
  { id: 'madero_cal_aumoniere', description: 'Aumoniere de hongos y puerro.' },
  { id: 'madero_cal_kebab', description: 'Kebab de res con salsa anticuchera.' },
  { id: 'madero_cal_rabas', description: 'Rabas acompañadas con mayonesa wasabi.' },
  { id: 'madero_cal_empanada', description: 'Tradicional empanada criolla de carne frita.' },
  { id: 'madero_cal_wrap', description: 'Wrap de vegetales con queso y curry tostado.' },
  { id: 'madero_cal_langostino', description: 'Langostino grillado, acompañado con jalea de maracuyá.' },
];

const MADERO_POSTRES: CateringMenuItem[] = [
  {
    id: 'madero_pos_chocolate',
    title: 'CHOCOLATE',
    description:
      'Cremoso de chocolate, helado de chocolate blanco, marquise de chocolate y compota de frutos rojos.',
  },
  {
    id: 'madero_pos_tres_leches',
    title: 'TRES LECHES',
    description: 'Tradicional postre tres leches de piña colada, frutas frescas y merengue quemado.',
  },
  {
    id: 'madero_pos_flan',
    title: 'FLAN',
    description: 'Flan clásico con crema chantilly y dulce de leche.',
  },
  {
    id: 'madero_pos_ddl',
    title: 'DULCE DE LECHE',
    description: 'Flan de dulce de leche con crema chantilly y cookie de coco.',
  },
  {
    id: 'madero_pos_frutillas',
    title: 'FRUTILLAS',
    description: 'Frutillas frescas, frutos rojos, merengue crocante, crema y helado de vainilla.',
  },
  {
    id: 'madero_pos_limon',
    title: 'LIMÓN',
    description: 'Nuestra versión de key lime pie con helado de americana y berries.',
  },
];

const MADERO_MESA_DULCE: CateringMenuItem[] = [
  { id: 'madero_md_pavlova', description: 'Pavlova con frutos rojos' },
  { id: 'madero_md_selva_negra', description: 'Selva Negra' },
  { id: 'madero_md_shot_blanco', description: 'Shot de mousse chocolate blanco' },
  { id: 'madero_md_shot_semiamargo', description: 'Shot de chocolate semiamargo' },
  { id: 'madero_md_tiramisu', description: 'Tiramisú' },
  { id: 'madero_md_cheesecake_frio', description: 'Cheesecake frio' },
  { id: 'madero_md_panna_cotta', description: 'Panna cotta de dulce de leche' },
  { id: 'madero_md_cremoso_choco', description: 'Cremoso de chocolate' },
  { id: 'madero_md_ny_cheesecake', description: 'New york cheesecake' },
  { id: 'madero_md_mousse_frutos', description: 'Mousse de frutos rojos' },
  { id: 'madero_md_lemon_pie', description: 'Lemon pie' },
  { id: 'madero_md_red_velvet', description: 'Red velvet' },
  { id: 'madero_md_chocotorta', description: 'Chocotorta' },
  { id: 'madero_md_carrot_cake', description: 'Carrot cake' },
  { id: 'madero_md_habanette', description: 'Habanette' },
  { id: 'madero_md_mousse_oreo', description: 'Mousse de Oreo' },
  { id: 'madero_md_macarrons', description: 'Macarrons' },
  { id: 'madero_md_brownies', description: 'Brownies de chocolate' },
  { id: 'madero_md_ensalada_frutas', description: 'Ensalada de frutas' },
  { id: 'madero_md_panqueques', description: 'Panqueques de dulce de leche y crema.' },
];

const MADERO_FIN_DE_FIESTA: CateringMenuItem[] = [
  {
    id: 'madero_fdf_obelisco',
    title: 'OBELISCO',
    description: 'Pizzas argentinas. Mozzarella - Napolitana - Jamón & marrones asados - Fugazzeta.',
  },
  {
    id: 'madero_fdf_heibe_wurst',
    title: 'HEIBE WURST',
    description: 'Hot Dogs estilo alemán acompañado con pan de viena y aderezos típicos.',
  },
  {
    id: 'madero_fdf_burger_fest',
    title: 'BURGER FEST',
    description:
      'Mini hamburguesas a la parrilla con pan brioche con aderezos y topping (tomate, pepinillos, queso cheddar, etc.).',
  },
  {
    id: 'madero_fdf_argentina',
    title: 'ARGENTINA',
    description:
      'Pernil de ternera horneado por 10 horas a baja temperatura con variedad de salsas y panes artesanales. (Opción válida solo para eventos de más de 70 invitados).',
  },
];

const MEET_BOCADITOS_FRIOS: CateringMenuItem[] = [
  { id: 'meet_frio_pulpo', description: 'Pulpo español, avocado y salsa rosita.' },
  { id: 'meet_frio_tartar', description: 'Tartar de salmón con crocante de papas.' },
  { id: 'meet_frio_quebrada', description: 'Quebrada de tomillo con queso brie y compota de cebollas.' },
  { id: 'meet_frio_polpetta', description: 'Polpetta de búfala y casco de membrillos.' },
  { id: 'meet_frio_langostinos', description: 'Frío de langostinos, mirin, lima y wasaby.' },
  { id: 'meet_frio_brise', description: 'Brise de carbón y sésamo, guacamole y langostinos.' },
  { id: 'meet_frio_tataki', description: 'Tataki de bife marinado con Baharat y labne fresco.' },
  { id: 'meet_frio_brusquettas', description: 'Brusquettas gourmet (queso brie, salmón y prosciutto).' },
];

const MEET_BOCADITOS_CALIENTES: CateringMenuItem[] = [
  { id: 'meet_cal_salmon', description: 'Salmón roti sobre sopa de maíz dulce y cilantro.' },
  { id: 'meet_cal_provoleta', description: 'Provoleta de cabra grillada, miel de caña y pimienta.' },
  { id: 'meet_cal_langostinos', description: 'Cola de langostinos crocante, aderezo Boulabaisse.' },
  { id: 'meet_cal_mollejas', description: 'Mollejas doradas con naranja y brotes de espinaca saute.' },
  { id: 'meet_cal_empanadita', description: 'Empanadita de lomo bien criolla con mojo de ajíes del norte.' },
  { id: 'meet_cal_torrejita', description: 'Torrejita de brócoli y estofado de hongos portobellos.' },
  { id: 'meet_cal_aumoniere', description: 'Aumoniere de hongos, puerro y queso azul.' },
  { id: 'meet_cal_keppe', description: 'Keppe libanés de trigo y zaatar.' },
];

const MEET_ESPACIOS: CateringMenuItem[] = [
  {
    id: 'meet_esp_boutique',
    title: 'ESPACIO BOUTIQUE',
    description: [
      'Vegetales encurtidos y en escabeche.',
      'Variedad de quesos de vaca y cabra.',
      'Fiambres clásicos y ahumados.',
      'Legumbres a la vinagreta.',
      'Ensaladas en copones.',
      'Hummus - Babaganoush.',
      'Quiches/Tortilla.',
      'Vegetales asados.',
      'Fondue de quesos Camembert.',
      'Variedad de panes artesanales.',
    ].join('\n'),
  },
  {
    id: 'meet_esp_fogon',
    title: 'ESPACIO FOGÓN Y HIERRO',
    description: [
      'Brocheta de lomo, vegetales y mollejas de cordero.',
      'Cabutia asada con fondue de queso.',
      'Brocheta de pollo marinado y vegetales.',
      'Brocheta de langostinos jumbo.',
      'Ratatouille con tomillo y balsámico en cuenco de barro (vegetariano).',
      'Papas rotas con huevo escalfado y salsa de queso ahumado (vegetariano).',
      'Mollejitas de vaca con extra brut y cebollitas baby.',
      'Riñoncitos a la plancha con Chardonnay y puerros asados.',
    ].join('\n'),
  },
  {
    id: 'meet_esp_nikkei',
    title: 'ESPACIO NIKKEI',
    description: [
      'Caliente en rechaud:',
      'Cortes de mar (salmón, lenguado, langostinos y calamares) a la Vizcaya.',
      'Salmón grillado Belewe acompañado de cremoso de papas y olivas negras.',
      'Colas de langostinos con crema de la pasión y vegetales blancos salteados.',
      '',
      'Fríos:',
      'Ensalada tropical de langostinos, mango verde, palmitos y salsa acevichada.',
      'Pulpitos grillados con papines andinos y frío de tomates asados.',
      'Salmón ahumado con sus salsas y toppings.',
    ].join('\n'),
  },
  {
    id: 'meet_esp_smokehouse',
    title: 'ESPACIO SMOKEHOUSE',
    description: [
      'Ribs Meat Chimichurri 8 HS - Costilla de vaca marinada con chimichurri.',
      'Roast Smoked Mustard 16 HS - Corte de res de 4 kg con aderezo de mostaza americana.',
      'Top Beef Mushrooms - Tapa de asado sazonada con adobo de hongos boletus secos.',
      'Pulled Pork - Bondiola marinada desmenuzada.',
      'Bacon Sweet Salt - Pechito de cerdo agridulce, salado por 3 días.',
      '',
      'Salsas: Barbacoa, Honey mustard, Mayonesa nikkei, Mostaneza.',
      '',
      'Acompañamientos: Chucrut, Tomato pesto, Cebollas encurtidas, Yellow pepper vinegar.',
    ].join('\n'),
  },
  {
    id: 'meet_esp_oaxaca',
    title: 'ESPACIO OAXACA',
    description: [
      'Quesadillas: Clásicas tortillas doradas a la plancha, rellenas con una cuidada selección de vegetales de estación salteados y abundante queso criollo hilado y fundido en su interior.',
      '',
      'Tacos & Burritos: Tortillas de trigo envueltas y rellenas con tierna carne de res braseada, combinada con un salteado de vegetales frescos y el toque distintivo, dulce y sutil del ají amarillo.',
      '',
      'Nachos con guacamole',
    ].join('\n'),
  },
  {
    id: 'meet_esp_sushi',
    title: 'ESPACIO SUSHI',
    description: [
      'Sushi de autor',
      'Servido en la barra directamente frente a los invitados. Arma, flambea y termina las piezas en el momento para asegurar la máxima frescura.',
      'Para el servicio, las piezas llegan al salón presentadas en barcos. Allí mismo, un cocinero o sushiman realiza el acabado final a la vista de todos los comensales.',
      '',
      'Variedades de piezas',
      '- Black Truffle.',
      '- Confitado.',
      '- Midori.',
      '- Sake Passion.',
      '- New York Mixto.',
      '',
      'Incluye todas las variedades de piezas.',
    ].join('\n'),
  },
];

const MEET_POSTRES: CateringMenuItem[] = [
  {
    id: 'meet_pos_parfait',
    description: 'Parfait de chocolate blanco y lima, coulis de mango y pasión, sorbet de vainilla.',
  },
  {
    id: 'meet_pos_frutilla',
    description:
      'Frutilla en texturas. Merengue de frutillas, mousse de frutilla, ice cream, frutillas frescas, crema chantilly.',
  },
  {
    id: 'meet_pos_sopa_cacao',
    description: 'Sopa de cacao y naranja, cremoso de chocolate, garrapiñada de nuez, croutons de cacao.',
  },
  {
    id: 'meet_pos_mousse_ddl',
    description:
      'Mousse de dulce de leche, sobre crocante sablee de nuez, helado de chocolate, crema de vainilla.',
  },
];

const MEET_AND_PEPI_MESA_DULCE_ITEMS = [
  { key: 'lemon_pie', description: 'Lemon pie.' },
  { key: 'brownie', description: 'Brownie.' },
  { key: 'cheesecake_ny', description: 'Cheesecake New York.' },
  { key: 'cheesecake_oreo', description: 'Cheesecake Oreo.' },
  { key: 'manilla', description: 'Manilla.' },
  { key: 'red_velvet', description: 'Red velvet.' },
  { key: 'chocotorta', description: 'Chocotorta.' },
  { key: 'mousse_maracuya', description: 'Mousse de maracuyá.' },
  { key: 'tarteletas_caramelo', description: 'Tarteletas de caramelo y manu tostado.' },
  { key: 'mousse_avellanas', description: 'Mousse de avellanas y chocolate.' },
  { key: 'tarteleta_pistacho', description: 'Tarteleta de pistacho y frutillas.' },
  { key: 'pavlova', description: 'Pavlova de frutos rojos.' },
  { key: 'selva_negra', description: 'Selva negra.' },
  { key: 'shot_choco_blanco', description: 'Shot de mousse de choco blanco.' },
  { key: 'shot_choco_semiamargo', description: 'Shot de chocolate semi amargo.' },
  { key: 'tiramisu', description: 'Tiramisú.' },
  { key: 'panna_corta_ddl', description: 'Panna corta de dulce de leche.' },
  { key: 'macarrons', description: 'Macarrons.' },
  { key: 'ensalada_frutas', description: 'Ensalada de frutas.' },
  { key: 'panqueques', description: 'Panqueques con crema y dulce de leche.' },
  { key: 'paletas_heladas', description: 'Paletas heladas.' },
];

const MEET_FIN_DE_FIESTA: CateringMenuItem[] = [
  {
    id: 'meet_fdf_argentino',
    title: 'Argentino',
    description:
      'Pernil de ternera horneado por 10 horas a baja temperatura, jugosa y crocante a la vez, con panes artesanales horneados en nuestra finca para sándwich, salsas y acompañamientos.',
  },
  {
    id: 'meet_fdf_costanera',
    title: 'Costanera Norte',
    description:
      'Sándwiches de bondiola de cerdo a las brasas, acompañados de salsas y toppings con nuestros panes artesanales.',
  },
  {
    id: 'meet_fdf_obelisco',
    title: 'Obelisco',
    description: 'Pizzas argentinas cortadas por metro con un toque gourmet y variedad de empanadas.',
  },
  {
    id: 'meet_fdf_burgers',
    title: 'Burgers & Hot Dogs',
    description:
      'Panchos alemanes acompañado por el tradicional pan de Viena y hamburguesas a la parrilla con aderezos y toppings (tomate, pepinillos, queso cheddar).',
  },
];

export const CATERING_MENUS: {
  madero: Record<CateringMenuModality, CateringMenuDefinition>;
  meet: Record<CateringMenuModality, CateringMenuDefinition>;
  pepi: CateringMenuDefinition;
} = {
  madero: {
    formal: {
      vendorKey: 'madero',
      vendorLabel: 'MADERO',
      singleMenu: false,
      modalityLabel: 'opción FORMAL',
      sections: [
        {
          id: 'madero_formal_frios',
          title: 'BOCADITOS FRÍOS',
          selectableAsGroup: true,
          groupSelectionId: 'madero_group_frios',
          items: [
            { id: 'madero_frio_tartar', description: 'Tartar de salmón con crema de wasabi.' },
            {
              id: 'madero_frio_bruschetta',
              description: 'Bruschetta, jamón crudo, tomates cherry quemados y cremoso de queso azul.',
            },
            {
              id: 'madero_frio_caprese',
              description: 'Pincho caprese, tomates frescos, mozzarella de búfala y pesto de albahaca fresca.',
            },
            {
              id: 'madero_frio_cookies',
              description: 'Cookies de queso con langostinos poche y guacamole.',
            },
            {
              id: 'madero_frio_langostinos',
              description: 'Frío de langostinos con mayonesa acevichada.',
            },
            {
              id: 'madero_frio_scons',
              description: 'Cream scons con queso cítrico y salmón ahumado.',
            },
          ],
        },
        {
          id: 'madero_formal_calientes',
          title: 'BOCADITOS CALIENTES',
          selectableAsGroup: true,
          groupSelectionId: 'madero_group_calientes',
          items: MADERO_BOCADITOS_CALIENTES,
        },
        {
          id: 'madero_formal_estaciones',
          title: 'ESTACIONES TRADICIONALES',
          subtitle: 'Se elige 1 cada 50 invitados',
          items: MADERO_STATIONS,
        },
        {
          id: 'madero_formal_adicionales',
          title: 'Estaciones Adicionales',
          items: MADERO_ESTACIONES_ADICIONALES,
        },
        {
          id: 'madero_formal_principal',
          title: 'Plato Principal',
          subtitle: '1 a elección',
          singleSelect: true,
          items: [
            {
              id: 'madero_pp_ojo_de_bife',
              title: 'OJO DE BIFE',
              description:
                'Ojo de bife braseado acompañado con cremoso de zanahoria, estofado de papines y tomates Cherry, terminado con salsa de hongos frescos, tomate platense y romero.',
            },
            {
              id: 'madero_pp_bife_de_lomo',
              title: 'BIFE DE LOMO',
              description:
                'Bife de lomo, panceta crocante, cremoso de papas, vegetales grillados y salsa Marchand con reducción de Malbec.',
            },
            {
              id: 'madero_pp_bondiola',
              title: 'BONDIOLA DE CERDO',
              description:
                'Bondiola de cerdo en cocción lenta por 3 horas de horno a baja temperatura, con batido de batatas, toffee y canela, cebolla caramelizada con cítricos, acompañado con salsa de barbacoa.',
            },
            {
              id: 'madero_pp_suprema',
              title: 'SUPREMA DE AVE',
              description:
                'Suprema de ave rellena de espinaca y puerros con hierbas frescas, envuelta en panceta, acompañado con risotto crocante de puerros y cebollas tiernas con estofado de hongos portobellos.',
            },
            {
              id: 'madero_pp_salmon',
              title: 'SALMÓN FRESCO',
              description:
                'Salmón fresco asado acompañado con ensalada nicoise de mejillones (consultar costo adicional).',
            },
          ],
        },
        {
          id: 'madero_formal_postre',
          title: 'POSTRE',
          subtitle: '1 a elección',
          items: MADERO_POSTRES,
        },
        {
          id: 'madero_formal_mesa_dulce',
          title: 'MESA DULCE',
          note: 'Torta principal: ROGEL DE 1 Mts x 15 cm · Incluye:',
          selectableAsGroup: true,
          groupSelectionId: 'madero_group_mesa_dulce',
          items: MADERO_MESA_DULCE,
        },
        {
          id: 'madero_formal_fin_de_fiesta',
          title: 'Fin de fiesta',
          subtitle: '1 a eleccion',
          items: MADERO_FIN_DE_FIESTA,
        },
      ],
    },
    cocktail: {
      vendorKey: 'madero',
      vendorLabel: 'MADERO',
      singleMenu: false,
      modalityLabel: 'opción Cocktail',
      sections: [
        {
          id: 'madero_cocktail_frios',
          title: 'BOCADITOS FRÍOS',
          selectableAsGroup: true,
          groupSelectionId: 'madero_group_frios',
          items: [
            { id: 'madero_frio_tartar', description: 'Tartar de salmón con crema de wasaby.' },
            {
              id: 'madero_frio_bruschetta',
              description: 'Bruschetta, jamón crudo, tomates cherry quemados y cremoso de queso azul.',
            },
            {
              id: 'madero_frio_caprese',
              description: 'Pincho caprese, tomates frescos, mozzarella de búfala y pesto de albahaca fresca.',
            },
            {
              id: 'madero_frio_cookies',
              description: 'Cookies de queso con langostinos poche y guacamole.',
            },
            {
              id: 'madero_frio_langostinos',
              description: 'Frío de langostinos con mayonesa acevichada.',
            },
            {
              id: 'madero_frio_scons',
              description: 'Cream scons con queso cítrico y salmón ahumado.',
            },
          ],
        },
        {
          id: 'madero_cocktail_calientes',
          title: 'BOCADITOS CALIENTES',
          selectableAsGroup: true,
          groupSelectionId: 'madero_group_calientes',
          items: MADERO_BOCADITOS_CALIENTES,
        },
        {
          id: 'madero_cocktail_estaciones',
          title: 'ESTACIONES TRADICIONALES',
          subtitle: 'Se elige 1 cada 50 invitados',
          items: MADERO_STATIONS,
        },
        {
          id: 'madero_cocktail_adicionales',
          title: 'Estaciones Adicionales',
          items: MADERO_ESTACIONES_ADICIONALES,
        },
        {
          id: 'madero_cocktail_cazuela',
          title: 'CAZUELA PRINCIPAL',
          subtitle: '1 a elección',
          singleSelect: true,
          items: [
            {
              id: 'madero_caz_beuf',
              title: 'BEUF BOURGUIGNON',
              description:
                'Tradicional plato de la cocina francesa a base de carne de ternera marinada de la víspera en vino tinto y vegetales, acompañada con mousseline de papa.',
            },
            {
              id: 'madero_caz_risotto',
              title: 'RISOTTO',
              description:
                'Risotto de arroz Carnaroli de grano ancho con tres variedades de hongos (champiñón, portobellos y voletus), terminado con manteca salada, queso reggianito argentino y gremolata de cítricos.',
            },
            {
              id: 'madero_caz_ragout',
              title: 'RAGOUT DE SILLA DE CORDERO',
              description:
                'Cuarto trasero de cordero braseado por 4 horas en vino Oporto, vegetales y especias, hongos voletus, acompañado con mousseline de boniato.',
            },
            {
              id: 'madero_caz_bondiola',
              title: 'BONDIOLA BRASEADA',
              description:
                'Bondiola braseada acompañada con batido de batatas, cítricos, salsa de miel y cerveza negra, y chips de batatas.',
            },
            {
              id: 'madero_caz_fricase',
              title: 'FRICASÉ DE AVE',
              description:
                'Suprema de ave salteada con vegetales, salsa de crema de mostaza de Dijon, coronado con salsa de olivas verdes y hongos de Paris. Acompañado con arroz pilaf y legumbres.',
            },
          ],
        },
        {
          id: 'madero_cocktail_postre',
          title: 'POSTRE',
          subtitle: '1 a elección',
          items: MADERO_POSTRES,
        },
        {
          id: 'madero_cocktail_mesa_dulce',
          title: 'MESA DULCE',
          note: 'Torta principal: ROGEL DE 1 Mts x 15 cm · Incluye:',
          selectableAsGroup: true,
          groupSelectionId: 'madero_group_mesa_dulce',
          items: MADERO_MESA_DULCE,
        },
        {
          id: 'madero_cocktail_fin_de_fiesta',
          title: 'Fin de fiesta',
          subtitle: '1 a eleccion',
          items: MADERO_FIN_DE_FIESTA,
        },
      ],
    },
  },
  meet: {
    formal: {
      vendorKey: 'meet',
      vendorLabel: 'MEET',
      singleMenu: false,
      modalityLabel: 'Opción FORMAL',
      sections: [
        {
          id: 'meet_formal_frios',
          groupTitle: 'BANDEJEO',
          title: 'Bocaditos fríos',
          selectableAsGroup: true,
          groupSelectionId: 'meet_group_frios',
          items: MEET_BOCADITOS_FRIOS,
        },
        {
          id: 'meet_formal_calientes',
          title: 'Bocaditos calientes',
          selectableAsGroup: true,
          groupSelectionId: 'meet_group_calientes',
          items: MEET_BOCADITOS_CALIENTES,
        },
        {
          id: 'meet_formal_espacios',
          title: 'ESPACIOS',
          subtitle: '1 cada 40 personas',
          items: MEET_ESPACIOS,
        },
        {
          id: 'meet_formal_principal',
          title: 'PLATO PRINCIPAL',
          subtitle: '1 a elección',
          singleSelect: true,
          items: [
            {
              id: 'meet_pp_ojo_de_bife',
              description:
                'Ojo de bife braseado en seco con mousseline de papas y pistachos, Tatin de tomates. Glass de trufas y setas.',
            },
            {
              id: 'meet_pp_lomo',
              description:
                'Lomo de ternera horneado, papa rosty, picke de zanahorias baby glaseadas, cremoso de espinaca. Salsa Marchand de Malbec.',
            },
            {
              id: 'meet_pp_ribs',
              description:
                'Nuestra versión de ribs de cerdo en salsa BBQ con papas Hasselback y ensalada de brotes y encurtidos.',
            },
            {
              id: 'meet_pp_gigot',
              description:
                'Gigot de cordero a baja temperatura, manjar de hongos, papines andinos y batatitas confitados. Jugo de cocción y Coreandro.',
            },
            {
              id: 'meet_pp_salmon',
              description:
                'Salmón rosado, risotto de quinoa, kabutia y anís estrellado, espárragos frescos, crema de curry y calabacín.',
            },
          ],
        },
        {
          id: 'meet_formal_postre',
          title: 'POSTRE',
          subtitle: '1 a elección',
          items: MEET_POSTRES,
        },
        {
          id: 'meet_formal_mesa_dulce',
          title: 'MESA DULCE',
          selectableAsGroup: true,
          groupSelectionId: 'meet_group_mesa_dulce',
          items: MEET_AND_PEPI_MESA_DULCE_ITEMS.map((item) => ({
            id: `meet_md_${item.key}`,
            description: item.description,
          })),
        },
        {
          id: 'meet_formal_fin_de_fiesta',
          title: 'FIN DE FIESTA',
          subtitle: '1 a elección',
          items: MEET_FIN_DE_FIESTA,
        },
      ],
    },
    cocktail: {
      vendorKey: 'meet',
      vendorLabel: 'MEET',
      singleMenu: false,
      modalityLabel: 'Opción Cocktail',
      sections: [
        {
          id: 'meet_cocktail_frios',
          groupTitle: 'BANDEJEO',
          title: 'Bocaditos fríos',
          selectableAsGroup: true,
          groupSelectionId: 'meet_group_frios',
          items: MEET_BOCADITOS_FRIOS,
        },
        {
          id: 'meet_cocktail_calientes',
          title: 'Bocaditos calientes',
          selectableAsGroup: true,
          groupSelectionId: 'meet_group_calientes',
          items: MEET_BOCADITOS_CALIENTES,
        },
        {
          id: 'meet_cocktail_espacios',
          title: 'ESPACIOS',
          subtitle: '1 cada 40 personas',
          items: MEET_ESPACIOS,
        },
        {
          id: 'meet_cocktail_cazuelas_carnes',
          groupTitle: 'CAZUELAS',
          title: 'Carnes & pescados',
          subtitle: '2 a elección',
          items: [
            {
              id: 'meet_caz_lomo',
              description: 'Lomo asado con salsa oscura de romero y hongos.',
            },
            {
              id: 'meet_caz_tejas',
              description: 'Tejas de bife de chorizo asado con caponata de vegetales y pesto de tomates picante.',
            },
            {
              id: 'meet_caz_ojo_de_bife',
              description: 'Ojo de bife estofado con champiñones y tomates asados.',
            },
            {
              id: 'meet_caz_ragout',
              description: 'Ragout de cordero especiado, oporto y tomillo.',
            },
            {
              id: 'meet_caz_ave_rellena',
              description:
                'Ave rellena con farse de pimientos y queso manchego acompañado de crema de maíz dulce e hinojos roti.',
            },
            {
              id: 'meet_caz_curry_pollo',
              description: 'Curry de pollo braseado, legumbre y coco tostado.',
            },
            {
              id: 'meet_caz_salmon_roulle',
              description: 'Salmón ROULLE grillado con crema de langostinos de coco.',
            },
            {
              id: 'meet_caz_pesca_blanca',
              description: 'Pesca blanca del día con crema de camarones y bisque de langostinos.',
            },
            {
              id: 'meet_caz_carre_cerdo',
              description: 'Carré de cerdo, cerveza negra y miel de caña.',
            },
            {
              id: 'meet_caz_bondiola',
              description: 'Bondiola de cerdo braseada con salsa oriental.',
            },
          ],
        },
        {
          id: 'meet_cocktail_cazuelas_guarniciones',
          title: 'Guarniciones',
          subtitle: '2 a elección',
          items: [
            {
              id: 'meet_gua_graten_papas',
              description: 'Graten de papas con queso REBLEUSSON y bacon.',
            },
            {
              id: 'meet_gua_papas_grand_mere',
              description: 'Papas grand mere (papas horneadas con hongos, cebollitas y bacon).',
            },
            {
              id: 'meet_gua_mousseline',
              description: 'Mousseline de papas con queso azul y extra virgen.',
            },
            {
              id: 'meet_gua_papas_bravas',
              description: 'Papas bravas con aliño de queso cheddar y paprika.',
            },
            {
              id: 'meet_gua_papas_rostie',
              description: 'Papas rostie con panceta y puerros caramelizados.',
            },
            {
              id: 'meet_gua_risotto_amargo',
              description: 'Risotto amargo con pomelo y queso de cabra.',
            },
            {
              id: 'meet_gua_hongos_horneados',
              description: 'Hongos horneados con tomates asados y vinagreta de frutos secos.',
            },
            {
              id: 'meet_gua_batatas_batidas',
              description: 'Batatas batidas con toffe y garah masala.',
            },
            {
              id: 'meet_gua_vegetales_horneados',
              description: 'Vegetales horneados con aceto balsámico y oliva extra virgen.',
            },
            {
              id: 'meet_gua_boniato',
              description: 'Boniato caramelizado con cítricos y anís.',
            },
            {
              id: 'meet_gua_choufleur',
              description: 'Choufleur gratín con queso Brie y avellanas.',
            },
            {
              id: 'meet_gua_coles',
              description: 'Coles al vapor con manteca Noissete y seco de mostaza.',
            },
          ],
        },
        {
          id: 'meet_cocktail_postre',
          title: 'POSTRE',
          subtitle: '1 a elección',
          items: MEET_POSTRES,
        },
        {
          id: 'meet_cocktail_mesa_dulce',
          title: 'MESA DULCE',
          selectableAsGroup: true,
          groupSelectionId: 'meet_group_mesa_dulce',
          items: MEET_AND_PEPI_MESA_DULCE_ITEMS.map((item) => ({
            id: `meet_md_${item.key}`,
            description: item.description,
          })),
        },
        {
          id: 'meet_cocktail_fin_de_fiesta',
          title: 'FIN DE FIESTA',
          subtitle: '1 a elección',
          items: MEET_FIN_DE_FIESTA,
        },
      ],
    },
  },
  pepi: {
    vendorKey: 'pepi',
    vendorLabel: 'PEPI GOURMET',
    singleMenu: true,
    sections: [
      {
        id: 'pepi_perniles_braseados',
        title: 'PERNILES & BRASEADOS',
        subtitle: '1 cada 40 personas.',
        items: [
          {
            id: 'pepi_perniles',
            title: 'Perniles',
            description: [
              'Cerdo horneado con costra de mostaza.',
              'Ternera asada por 6 horas con salmuera y hierbas frescas.',
              'Tren de búfalo ahumado por 8 horas (bife de chorizo y ojo de bife) en reducción de Malbec.',
              'Gigot de cordero cocinado a baja temperatura con pesto de albahaca y menta.',
            ].join('\n'),
          },
          {
            id: 'pepi_braseados',
            title: 'Braseados',
            description: [
              'Bondiola de cerdo aromatizada con romero y salsa BBQ.',
              'Corte de ternera horneada en su jugo de cocción con vegetales.',
              'Ragout de búfalo en cocción larga con hongos de pino y tomate platense.',
            ].join('\n'),
          },
        ],
      },
      {
        id: 'pepi_tablas_canastas',
        title: 'TABLAS & CANASTAS',
        items: [
          {
            id: 'pepi_tablas_canastas_item',
            title: 'Tablas & canastas',
            description:
              'Tablas & canastas combina tablas de quesos, fiambres seleccionados, almendras y encurtidos. Se complementa con opciones calientes recién hechas como buñuelos caseros y empanadas de carne, pollo, verdura y hongos.',
          },
        ],
      },
      {
        id: 'pepi_postre',
        title: 'POSTRE',
        subtitle: '1 a elección',
        items: [
          {
            id: 'pepi_pos_flan',
            title: 'Flan casero',
            description: 'Dulce de leche y crema.',
          },
          {
            id: 'pepi_pos_helado',
            title: 'Helado',
            description: 'Compota de frutos.',
          },
          {
            id: 'pepi_pos_panqueque',
            title: 'Panqueque',
            description: 'Dulce de leche y crema.',
          },
        ],
      },
      {
        id: 'pepi_mesa_dulce',
        title: 'MESA DULCE',
        selectableAsGroup: true,
        groupSelectionId: 'pepi_group_mesa_dulce',
        items: MEET_AND_PEPI_MESA_DULCE_ITEMS.map((item) => ({
          id: `pepi_md_${item.key}`,
          description: item.description,
        })),
      },
      {
        id: 'pepi_fin_de_fiesta',
        title: 'FIN DE FIESTA',
        items: [
          {
            id: 'pepi_fdf_pizzas',
            description: 'Variedad de pizzas.',
          },
        ],
      },
    ],
  },
};

export function getCateringMenuDefinition(
  vendorKey: CateringMenuVendorKey,
  modality?: CateringMenuModality | ''
): CateringMenuDefinition | null {
  if (vendorKey === 'pepi') return CATERING_MENUS.pepi;
  if (modality === 'formal' || modality === 'cocktail') {
    return CATERING_MENUS[vendorKey][modality];
  }
  return null;
}
