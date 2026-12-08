import { LeaveReasonType, LeaveRequestType } from './enums/leave-request.enums';

export enum LeaveLegalRegime {
  AGREEMENT = 'AGREEMENT',
  CONTRACT = 'CONTRACT',
}

export interface LeaveLegalDefinition {
  value: LeaveReasonType;
  label: string;
  article: string;
  detail: string;
  limit: string;
  type: LeaveRequestType;
}

const paid = LeaveRequestType.PAID;
const unpaid = LeaveRequestType.UNPAID;

export const AGREEMENT_LEAVE_CATALOG: LeaveLegalDefinition[] = [
  { value: LeaveReasonType.IHSS, label: 'Enfermedad', article: 'Artículo 130 numeral 1', limit: 'Según lo dispuesto por la normativa aplicable', detail: 'Por enfermedad, gravidez o maternidad, accidentes u otras causas previstas en la Ley del Seguro Social y demás leyes de previsión social.', type: paid },
  { value: LeaveReasonType.DEATH, label: 'Duelo familiar', article: 'Artículo 130 numeral 2 inciso a', limit: '5 días hábiles; hasta 9 si ocurrió fuera del domicilio', detail: 'Aplica por fallecimiento de padres, hijos, hermanos, cónyuge o compañera(o) de hogar.', type: paid },
  { value: LeaveReasonType.EXTENDED_DEATH, label: 'Duelo por parentesco extendido', article: 'Artículo 130 numeral 2 inciso b', limit: 'Hasta 3 días hábiles', detail: 'Aplica por fallecimiento de otro pariente comprendido dentro del cuarto grado de consanguinidad o segundo de afinidad.', type: paid },
  { value: LeaveReasonType.MARRIAGE, label: 'Matrimonio', article: 'Artículo 130 numeral 2 inciso c', limit: '6 días en primeras nupcias; 3 en segundas o posteriores', detail: 'Licencia remunerada por matrimonio.', type: paid },
  { value: LeaveReasonType.UNION_EVENT, label: 'Eventos y reuniones laborales', article: 'Artículo 130 numeral 2 inciso d', limit: 'Por el tiempo razonable que dure la actividad', detail: 'Asambleas, congresos, reuniones u otros eventos promovidos por una organización gremial reconocida.', type: paid },
  { value: LeaveReasonType.STUDY, label: 'Estudios o adiestramiento', article: 'Artículos 131 y 132', limit: 'Por el tiempo estrictamente necesario', detail: 'Estudios o programas temporales relacionados directamente con las funciones del cargo.', type: paid },
  { value: LeaveReasonType.COURT_APPEARANCE, label: 'Comparecencia ante tribunal', article: 'Artículo 134 numeral 1', limit: 'Por el tiempo necesario', detail: 'Comparecencia ante un Tribunal u Órgano Administrativo por interés directo o citación legal.', type: paid },
  { value: LeaveReasonType.CALAMITY, label: 'Calamidad', article: 'Artículo 134 numeral 3', limit: 'Según las circunstancias acreditadas', detail: 'Casos de calamidad pública que afecten al servidor o sus parientes.', type: paid },
  { value: LeaveReasonType.FAMILY_CARE, label: 'Cuidado familiar', article: 'Artículo 134 numeral 4', limit: 'Por el tiempo necesario acreditado', detail: 'Enfermedad grave de padres, hijos, hermanos, cónyuge o compañera(o) de hogar.', type: paid },
  { value: LeaveReasonType.OFFICIAL_COMMISSION, label: 'Comisiones especiales oficiales', article: 'Artículo 134 numeral 5', limit: 'Por la duración de la comisión', detail: 'Comisiones de interés para la Administración Pública u obligaciones cívicas.', type: paid },
  { value: LeaveReasonType.OTHER_JUSTIFIED, label: 'Otras razones justificadas', article: 'Artículo 134 numeral 6', limit: 'Según la razón debidamente calificada', detail: 'Otras razones previstas o de conveniencia para la Administración Pública.', type: paid },
  { value: LeaveReasonType.PERSONAL, label: 'Asuntos personales justificados', article: 'Artículo 136 numeral 6', limit: 'Según la circunstancia calificada', detail: 'Licencia no remunerada por circunstancias donde prevalece el interés personal.', type: unpaid },
];

export const CONTRACT_LEAVE_CATALOG: LeaveLegalDefinition[] = [
  { value: LeaveReasonType.IHSS, label: 'Enfermedad', article: 'Artículo 44 numeral 1', limit: 'Según disponga el IHSS; hasta seis meses durante un año', detail: 'Por enfermedad, gravidez o maternidad, accidentes u otras causas de seguridad social. Donde no exista IHSS se acredita mediante certificación médica refrendada.', type: paid },
  { value: LeaveReasonType.DEATH, label: 'Duelo familiar', article: 'Artículo 44 numeral 2 inciso a', limit: '5 días hábiles; 9 si el fallecimiento o funeral ocurre fuera del domicilio', detail: 'Fallecimiento de padres, hijos, hermanos, cónyuge o compañera(o) de hogar.', type: paid },
  { value: LeaveReasonType.EXTENDED_DEATH, label: 'Duelo por parentesco extendido', article: 'Artículo 44 numeral 2 inciso b', limit: '3 días hábiles', detail: 'Fallecimiento de otro pariente dentro del cuarto grado de consanguinidad o segundo de afinidad.', type: paid },
  { value: LeaveReasonType.MARRIAGE, label: 'Matrimonio', article: 'Artículo 44 numeral 3', limit: '6 días hábiles', detail: 'Licencia remunerada por matrimonio, acreditada con el certificado correspondiente.', type: paid },
  { value: LeaveReasonType.UNION_EVENT, label: 'Asambleas y eventos gremiales', article: 'Artículo 44 numeral 4', limit: 'Por el tiempo previsto para su duración', detail: 'Asambleas, congresos u otros eventos de organizaciones gremiales reconocidas, siempre que no interfieran con las actividades del área.', type: paid },
  { value: LeaveReasonType.CALAMITY, label: 'Calamidad doméstica', article: 'Artículo 44 numeral 5', limit: 'Hasta 8 días hábiles; excepcionalmente hasta 30', detail: 'Calamidad doméstica, caso fortuito o fuerza mayor debidamente comprobada.', type: paid },
  { value: LeaveReasonType.FAMILY_CARE, label: 'Cuidado familiar', article: 'Artículo 44 numeral 5', limit: 'Hasta 8 días hábiles; excepcionalmente hasta 30', detail: 'Atención de padres, cónyuge, hijos o abuelos por enfermedad comprobada que requiera atención personal.', type: paid },
  { value: LeaveReasonType.COURT_APPEARANCE, label: 'Comparecencia ante tribunal', article: 'Artículo 44 numeral 6', limit: 'Por el tiempo necesario', detail: 'Comparecencia ante Tribunal de Justicia u Órgano Administrativo por interés directo o citación legal.', type: paid },
  { value: LeaveReasonType.STUDY, label: 'Estudio y formación', article: 'Artículo 44 numeral 7', limit: 'Según el programa autorizado', detail: 'Estudios, formación y capacitación autorizados por la Dirección del SENASA y Recursos Humanos.', type: paid },
  { value: LeaveReasonType.PERSONAL, label: 'Otras razones justificadas', article: 'Artículo 45 numeral 5', limit: 'Según la circunstancia calificada', detail: 'Licencia no remunerada cuando prevalece el interés personal y no se pone en precario el servicio.', type: unpaid },
];

export const leaveRegimeForModality = (modality?: string | null) =>
  String(modality || '').trim().toLowerCase() === 'servicio civil'
    ? LeaveLegalRegime.AGREEMENT
    : LeaveLegalRegime.CONTRACT;

export const catalogForRegime = (regime: LeaveLegalRegime) =>
  regime === LeaveLegalRegime.AGREEMENT ? AGREEMENT_LEAVE_CATALOG : CONTRACT_LEAVE_CATALOG;
