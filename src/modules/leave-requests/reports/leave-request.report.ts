import { join } from 'path';
import { TDocumentDefinitions } from 'pdfmake/interfaces';
import { LeaveRequest } from '../entities/leave-request.entity';
import {
  LeaveReasonType,
  LeaveRequestType,
} from '../enums/leave-request.enums';
import { LeaveLegalRegime, leaveRegimeForModality } from '../leave-legal-catalog';

export type LeavePdfDestination = 'HR' | 'DIRECTOR' | 'FINAL';
const DIRECTOR = 'DR. RAFAEL ENRIQUE RODRIGUEZ ALVARADO';
const DIRECTOR_TITLE = 'DIRECTOR GENERAL DEL SENASA';
const HR_DIRECTOR = 'ING. KEVIN ERNESTO MENDOZA LIRA';
const HR_TITLE = 'DIRECTOR DE RECURSOS HUMANOS Y CAPACITACION DEL SENASA';
const LETTERHEAD = join(__dirname, '../assets/official-letterhead.png');
// Posición vertical de las firmas. Un valor menor las sube; uno mayor las baja.
const HR_SIGNATURE_TOP_MARGIN = -340;
const GENERAL_DIRECTOR_SIGNATURE_TOP_MARGIN = -345;
// Posición horizontal respecto al centro. Negativo: izquierda; positivo: derecha.
const HR_SIGNATURE_HORIZONTAL_OFFSET = 30;
const GENERAL_DIRECTOR_SIGNATURE_HORIZONTAL_OFFSET = -40;

const employeeName = (request: LeaveRequest) =>
  [
    request.employee?.firstName,
    request.employee?.middleName,
    request.employee?.lastName,
    request.employee?.secondLastName,
  ]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
const leaveLabel = (request: LeaveRequest) =>
  request.type === LeaveRequestType.PAID
    ? 'LICENCIA REMUNERADA'
    : 'LICENCIA NO REMUNERADA';
const agreementLegalBasis = (request: LeaveRequest) =>
  ({
    [LeaveReasonType.DEATH]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 130 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL: LICENCIAS REMUNERADAS, numeral 2, inciso a): Por duelo, si hubiere fallecido uno de los padres del servidor o uno de sus hijos, hermanos, cónyuge o compañera o compañero de hogar, se concederán cinco (5) días hábiles; si el fallecido hubiere habitado en lugar diferente al domicilio del servidor, se podrán conceder hasta nueve (9) días hábiles, atendiendo la distancia y demás circunstancias.',
    [LeaveReasonType.EXTENDED_DEATH]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 130 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 2, inciso b): Si ocurriere el fallecimiento de un pariente diferente a los anteriormente indicados, comprendido dentro del cuarto grado de consanguinidad o segundo de afinidad, podrán concederse hasta tres (3) días hábiles.',
    [LeaveReasonType.MARRIAGE]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 130 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 2, inciso c): Por matrimonio se concederán seis (6) días hábiles cuando se trate de primeras nupcias, o tres (3) días hábiles si se tratare de segundas o posteriores.',
    [LeaveReasonType.UNION_EVENT]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 130 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 2, inciso d): Para asistir a asambleas, congresos, reuniones de trabajo, cursos de capacitación u otros eventos similares promovidos por la organización gremial legalmente reconocida, o para cumplir comisiones relacionadas con dicha organización, por el tiempo razonable previsto para su duración.',
    [LeaveReasonType.PERSONAL]:
      'Fundamentando la petición del colaborador en el artículo 136 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL: LICENCIAS NO REMUNERADAS, numeral 6: Otras circunstancias calificadas en las que prevalezca el interés personal del servidor y no el de la Administración Pública, siempre que no se ponga en precario el servicio.',
    [LeaveReasonType.IHSS]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 130 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 1: Por enfermedad, gravidez o maternidad, accidentes u otras causas previstas en la Ley del Seguro Social y demás leyes de previsión social, de acuerdo con lo que allí se disponga.',
    [LeaveReasonType.STUDY]:
      request.type === LeaveRequestType.UNPAID
        ? 'Fundamentando la petición del colaborador en el ARTÍCULO 136 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL: LICENCIAS NO REMUNERADAS, numeral 3: Participar en programas de adiestramiento planificados o programados por organismos no sujetos a la Ley y sobre materias que no tengan relación directa con las funciones propias del cargo, aun cuando fueren de interés profesional para el servidor.'
        : 'Fundamentando la petición del colaborador en los ARTÍCULOS 131 y 132 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL: Podrá concederse licencia remunerada para estudios relacionados directamente con las funciones propias del cargo y para participar en programas temporales de adiestramiento relacionados con dichas funciones, por el tiempo estrictamente necesario.',
    [LeaveReasonType.COURT_APPEARANCE]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 134 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 1: La comparecencia ante cualquier Tribunal de Justicia u Órgano Administrativo, cuando se conozca de un asunto en el que tenga interés legítimo y directo el servidor, o cuando fuere legalmente citado o emplazado para tal efecto.',
    [LeaveReasonType.CALAMITY]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 134 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 3: En casos de calamidad pública, cuando el servidor o sus parientes dentro del cuarto grado de consanguinidad o segundo de afinidad resultaren afectados y requirieren atención o asistencia inmediata, o cuando el servidor deba prestar servicios de socorro o ayuda.',
    [LeaveReasonType.FAMILY_CARE]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 134 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 4: La enfermedad grave de cualquiera de los padres, hijos, hermanos, cónyuge o compañera o compañero de hogar del servidor, previa acreditación médica y evidencia de que fuere imprescindible su asistencia.',
    [LeaveReasonType.OFFICIAL_COMMISSION]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 134 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 5: El desempeño de comisiones especiales, dentro o fuera del país, cuando fuere de interés para la Administración Pública, o para el cumplimiento de obligaciones cívicas previstas en la legislación.',
    [LeaveReasonType.OTHER_JUSTIFIED]:
      'Fundamentando la petición del colaborador en el ARTÍCULO 134 del REGLAMENTO DE LA LEY DE SERVICIO CIVIL, numeral 6: Otras razones calificadas previstas en el Reglamento Interior o que, a juicio del titular de la dependencia, fueren de conveniencia o interés para la Administración Pública.',
  })[request.reasonType];

const contractLegalBasis = (request: LeaveRequest) =>
  ({
    [LeaveReasonType.IHSS]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 1, del REGLAMENTO INTERNO DEL SENASA: Por enfermedad, gravidez o maternidad, accidentes u otras causas previstas en la Ley del Seguro Social y demás leyes de prevención y seguridad social, por el tiempo que disponga el IHSS.',
    [LeaveReasonType.DEATH]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 2, inciso a), del REGLAMENTO INTERNO DEL SENASA: Por duelo ante el fallecimiento de padres, hijos, hermanos, cónyuge o compañera o compañero de hogar, se concederán cinco (5) días hábiles, o nueve (9) cuando el fallecido hubiere habitado o el funeral se realice fuera del domicilio del colaborador.',
    [LeaveReasonType.EXTENDED_DEATH]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 2, inciso b), del REGLAMENTO INTERNO DEL SENASA: Por fallecimiento de otro pariente comprendido dentro del cuarto grado de consanguinidad o segundo de afinidad, se concederán tres (3) días hábiles.',
    [LeaveReasonType.MARRIAGE]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 3, del REGLAMENTO INTERNO DEL SENASA: Por matrimonio se concederán seis (6) días hábiles, debiendo acreditarse con el Certificado de Matrimonio.',
    [LeaveReasonType.UNION_EVENT]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 4, del REGLAMENTO INTERNO DEL SENASA: Para asistir a asambleas, congresos u otros eventos similares promovidos por organizaciones gremiales legalmente reconocidas, por el tiempo previsto para su duración.',
    [LeaveReasonType.CALAMITY]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 5, del REGLAMENTO INTERNO DEL SENASA: Por calamidad doméstica, caso fortuito o fuerza mayor debidamente comprobada, hasta por ocho (8) días hábiles y, en casos calificados, hasta por treinta (30) días.',
    [LeaveReasonType.FAMILY_CARE]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 5, del REGLAMENTO INTERNO DEL SENASA: Para atender a padres, cónyuge, hijos o abuelos en casos de enfermedad comprobada que requiera atención personal, hasta por ocho (8) días hábiles y, en casos calificados, hasta por treinta (30) días.',
    [LeaveReasonType.COURT_APPEARANCE]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 6, del REGLAMENTO INTERNO DEL SENASA: Por comparecencia ante cualquier Tribunal de Justicia u Órgano Administrativo, por interés legítimo y directo o por citación o emplazamiento legal.',
    [LeaveReasonType.STUDY]: 'Fundamentando la petición del colaborador en el ARTÍCULO 44, numeral 7, del REGLAMENTO INTERNO DEL SENASA: Por razones de estudio, programas de formación y capacitación, previo análisis y aprobación de Recursos Humanos y autorización de la Dirección del SENASA.',
    [LeaveReasonType.PERSONAL]: 'Fundamentando la petición del colaborador en el ARTÍCULO 45, numeral 5, del REGLAMENTO INTERNO DEL SENASA: LICENCIAS NO REMUNERADAS, por otras circunstancias calificadas en las que prevalezca el interés personal del colaborador y no el del SENASA, siempre que no se ponga en precario el servicio.',
  })[request.reasonType];

const legalBasis = (request: LeaveRequest) => {
  const activeJob = request.employee?.jobRecords?.find((item) => item.isCurrent && item.status === 'ACTIVE') || request.employee?.jobRecords?.[0];
  const regime = request.legalRegime || leaveRegimeForModality(activeJob?.modality?.name);
  return regime === LeaveLegalRegime.CONTRACT
    ? contractLegalBasis(request)
    : agreementLegalBasis(request);
};

const reportDate = () =>
  new Intl.DateTimeFormat('es-HN', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  })
    .format(new Date())
    .toUpperCase();
const periodDate = (value: string) => {
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  const date = new Date(year, month - 1, day, 12);
  const words = [
    '',
    'primero',
    'dos',
    'tres',
    'cuatro',
    'cinco',
    'seis',
    'siete',
    'ocho',
    'nueve',
    'diez',
    'once',
    'doce',
    'trece',
    'catorce',
    'quince',
    'dieciséis',
    'diecisiete',
    'dieciocho',
    'diecinueve',
    'veinte',
    'veintiuno',
    'veintidós',
    'veintitrés',
    'veinticuatro',
    'veinticinco',
    'veintiséis',
    'veintisiete',
    'veintiocho',
    'veintinueve',
    'treinta',
    'treinta y uno',
  ];
  const weekday = new Intl.DateTimeFormat('es-HN', { weekday: 'long' }).format(
    date,
  );
  const monthName = new Intl.DateTimeFormat('es-HN', { month: 'long' }).format(
    date,
  );
  return `${weekday} ${words[day]} (${String(day).padStart(2, '0')}) de ${monthName} del ${year}`;
};
const definition = (
  content: TDocumentDefinitions['content'],
): TDocumentDefinitions => ({
  pageSize: 'LETTER',
  pageMargins: [55, 112, 55, 72],
  background: {
    image: LETTERHEAD,
    width: 612,
    height: 792,
    absolutePosition: { x: 0, y: 0 },
  },
  defaultStyle: { font: 'Georgias', fontSize: 10.5, lineHeight: 1.15 },
  content,
});
const heading = (to: string, from: string, label: string) =>
  [
    {
      columns: [
        { width: 70, text: 'PARA:', bold: true },
        { text: to, bold: true },
      ],
    },
    {
      columns: [
        { width: 70, text: 'DE:', bold: true },
        { text: from, bold: true },
      ],
      margin: [0, 34, 0, 0],
    },
    {
      columns: [
        { width: 70, text: 'ASUNTO:', bold: true },
        { text: label, bold: true },
      ],
      margin: [0, 28, 0, 0],
    },
    {
      columns: [
        { width: 70, text: 'FECHA:', bold: true },
        { text: reportDate(), bold: true },
      ],
      margin: [0, 10, 0, 8],
    },
    {
      canvas: [
        {
          type: 'line',
          x1: 0,
          y1: 0,
          x2: 500,
          y2: 0,
          lineWidth: 2,
          lineColor: '#5b9bd5',
        },
      ],
      margin: [0, 0, 0, 14],
    },
  ] as any[];

export const buildHrToDirectorLeaveReport = (
  request: LeaveRequest,
): TDocumentDefinitions => {
  const label = leaveLabel(request);
  return definition([
    {
      text: request.requestNumber,
      alignment: 'center',
      bold: true,
      margin: [0, 0, 0, 28],
    },
    ...heading(
      `${DIRECTOR}\n${DIRECTOR_TITLE}`,
      `${HR_DIRECTOR}\n${HR_TITLE}`,
      label,
    ),
    {
      text: [
        { text: 'Vista la solicitud presentada por el colaborador ' },
        { text: employeeName(request), bold: true },
        {
          text: `, quien solicita ${label.toLowerCase()} por ${request.businessDays} día(s) hábil(es), del ${request.startDate} al ${request.endDate}.`,
        },
      ],
      alignment: 'justify',
    },
    { text: legalBasis(request), alignment: 'justify', margin: [0, 14, 0, 0] },
    {
      text: [
        {
          text: 'La Dirección de Recursos Humanos y Capacitación, basada en el artículo precedente, opina lo siguiente: ',
        },
        {
          text: `Que se proceda a otorgar ${label.toLowerCase()} al colaborador ${employeeName(request)}, por el período solicitado.`,
          bold: true,
        },
      ],
      alignment: 'justify',
      margin: [0, 14, 0, 0],
    },
    {
      image: join(__dirname, '../assets/hr-signature.png'),
      width: 230,
      alignment: 'center',
      margin: [0, 0, 0, 0],
      relativePosition: {
        x: HR_SIGNATURE_HORIZONTAL_OFFSET,
        y: HR_SIGNATURE_TOP_MARGIN,
      },
    },
    { text: 'Cc: Archivo', fontSize: 9, margin: [0, 18, 0, 0] },
  ]);
};

export const buildFinalLeaveDecisionReport = (
  request: LeaveRequest,
): TDocumentDefinitions => {
  const label = leaveLabel(request);
  const requiresDirectorResolution = request.businessDays > 3;
  const records = request.employee?.jobRecords || [];
  const job =
    records.find((item) => item.isCurrent && item.status === 'ACTIVE') ||
    records[0];
  const position =
    job?.position?.name?.toUpperCase() || 'COLABORADOR DEL SENASA';
  const modality =
    job?.modality?.name?.trim().toLocaleLowerCase('es-HN') === 'servicio civil'
      ? 'Acuerdo'
      : 'Contrato';
  return definition([
    {
      text: request.requestNumber,
      alignment: 'center',
      bold: true,
      margin: [0, 0, 0, 28],
    },
    ...heading(
      `${employeeName(request)}\n${position}`,
      requiresDirectorResolution
        ? `${DIRECTOR}\n${DIRECTOR_TITLE}`
        : `${HR_DIRECTOR}\n${HR_TITLE}`,
      label,
    ),
    {
      text: [
        { text: 'Vista la nota presentada por el colaborador ' },
        { text: employeeName(request), bold: true },
        {
          text: `, quien labora por la modalidad de ${modality}, en donde solicita ${label.toLowerCase()} del día `,
        },
        { text: periodDate(request.startDate), bold: true, italics: true },
        { text: ' al ' },
        { text: periodDate(request.endDate), bold: true, italics: true },
        { text: '. Adjunta documentación correspondiente.' },
      ],
      alignment: 'justify',
    },
    { text: legalBasis(request), alignment: 'justify', margin: [0, 14, 0, 0] },
    {
      text: [
        {
          text: requiresDirectorResolution
            ? 'En vista de contar con un dictamen favorable de la Jefatura de Personal, basada en el artículo precedente, esta Dirección General establece: '
            : 'La Dirección de Recursos Humanos y Capacitación, basada en el artículo precedente, opina lo siguiente: ',
        },
        {
          text: `Que se proceda a otorgar ${label.toLowerCase()} al colaborador ${employeeName(request)}, por el período solicitado.`,
          bold: true,
        },
      ],
      alignment: 'justify',
      margin: [0, 14, 0, 0],
    },
    {
      image: join(
        __dirname,
        requiresDirectorResolution
          ? '../assets/director-general-signature.jpg'
          : '../assets/hr-signature.png',
      ),
      width: requiresDirectorResolution ? 300 : 230,
      alignment: 'center',
      relativePosition: {
        x: requiresDirectorResolution
          ? GENERAL_DIRECTOR_SIGNATURE_HORIZONTAL_OFFSET
          : HR_SIGNATURE_HORIZONTAL_OFFSET,
        y: requiresDirectorResolution
          ? GENERAL_DIRECTOR_SIGNATURE_TOP_MARGIN
          : HR_SIGNATURE_TOP_MARGIN,
      },
      margin: [0, 0, 0, 0],
    },
    { text: 'Cc: Archivo', fontSize: 9, margin: [0, 18, 0, 0] },
  ]);
};

export const buildLeaveRequestReport = (
  request: LeaveRequest,
  destination: LeavePdfDestination,
): TDocumentDefinitions =>
  destination === 'FINAL'
    ? buildFinalLeaveDecisionReport(request)
    : buildHrToDirectorLeaveReport(request);
