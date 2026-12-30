/** The parts of a `Flow` design that the engine reads. Everything else in a body is kept and ignored. */

export interface FlowValueRef {
  readonly stringValue?: string | null;
  readonly numberValue?: number | null;
  readonly booleanValue?: boolean | null;
  readonly dateValue?: string | null;
  readonly dateTimeValue?: string | null;
  readonly elementReference?: string | null;
  readonly formulaExpression?: string | null;
}

export interface FlowConnector {
  readonly targetReference: string;
  readonly isGoTo?: boolean | null;
}

export type FlowOperator =
  | 'EqualTo' | 'NotEqualTo' | 'GreaterThan' | 'LessThan' | 'GreaterThanOrEqualTo' | 'LessThanOrEqualTo' | 'StartsWith' | 'EndsWith'
  | 'Contains' | 'IsNull' | 'IsBlank' | 'IsEmpty' | 'IsChanged' | 'WasSet' | 'WasSelected' | 'WasVisited' | 'In' | 'NotIn' | 'HasError' | 'None';

export interface FlowCondition {
  readonly leftValueReference: string;
  readonly operator: FlowOperator;
  readonly rightValue?: FlowValueRef | null;
}

export interface FlowFilter {
  readonly field: string;
  readonly operator: FlowOperator;
  readonly value?: FlowValueRef | null;
}

export interface FieldAssignment {
  readonly field: string;
  readonly value?: FlowValueRef | null;
}

export interface NamedValue {
  readonly name: string;
  readonly value?: FlowValueRef | null;
}

export interface OutputAssignment {
  readonly name?: string;
  readonly field?: string;
  readonly assignToReference: string;
}

interface FlowNode {
  readonly name: string;
  readonly label?: string | null;
  readonly description?: string | null;
  readonly connector?: FlowConnector | null;
  readonly faultConnector?: FlowConnector | null;
}

export interface FlowAssignmentElement extends FlowNode {
  readonly assignmentItems?: readonly { readonly assignToReference: string; readonly operator: AssignmentOperator; readonly value?: FlowValueRef | null }[];
}

export type AssignmentOperator =
  | 'Assign' | 'Add' | 'Subtract' | 'AddItem' | 'AddAtStart' | 'AssignCount' | 'RemoveFirst' | 'RemoveAll' | 'RemoveBeforeFirst'
  | 'RemoveAfterFirst' | 'RemovePosition' | 'RemoveUncommon';

export interface FlowDecision extends FlowNode {
  readonly defaultConnector?: FlowConnector | null;
  readonly defaultConnectorLabel?: string | null;
  readonly rules?: readonly FlowRule[];
}

export interface FlowRule {
  readonly name: string;
  readonly label?: string | null;
  readonly conditionLogic?: string | null;
  readonly conditions?: readonly FlowCondition[];
  readonly connector?: FlowConnector | null;
  readonly doesRequireRecordChangedToMeetCriteria?: boolean | null;
}

export interface FlowLoop extends FlowNode {
  readonly collectionReference: string;
  readonly iterationOrder?: 'Asc' | 'Desc' | null;
  readonly assignNextValueToReference?: string | null;
  readonly nextValueConnector?: FlowConnector | null;
  readonly noMoreValuesConnector?: FlowConnector | null;
}

interface Filtered {
  readonly filterLogic?: string | null;
  readonly filters?: readonly FlowFilter[];
}

interface Sorted {
  readonly sortField?: string | null;
  readonly sortOrder?: 'Asc' | 'Desc' | null;
  readonly limit?: FlowValueRef | number | null;
}

export interface FlowRecordLookup extends FlowNode, Filtered, Sorted {
  readonly object: string;
  readonly getFirstRecordOnly?: boolean | null;
  readonly storeOutputAutomatically?: boolean | null;
  readonly assignNullValuesIfNoRecordsFound?: boolean | null;
  readonly queriedFields?: readonly string[];
  readonly outputReference?: string | null;
  readonly outputAssignments?: readonly OutputAssignment[];
}

/** With the `operation…` members it checks for matching records first, by its filters: see `match.ts`. */
export interface FlowRecordCreate extends FlowNode, Filtered {
  readonly object?: string | null;
  readonly operationOneMatchingRecord?: 'UpdateMatchingRecord' | 'SkipMatchingRecord' | null;
  readonly operationMultMatchingRecords?: 'UpdateLatestRecord' | 'SkipAllRecords' | null;
  readonly operationMultipleMatchingRecords?: 'UpdateLatestRecord' | 'SkipAllRecords' | null;
  readonly inputAssignments?: readonly FieldAssignment[];
  readonly inputReference?: string | null;
  readonly assignRecordIdToReference?: string | null;
  readonly storeOutputAutomatically?: boolean | null;
}

export interface FlowRecordUpdate extends FlowNode, Filtered {
  readonly object?: string | null;
  readonly inputAssignments?: readonly FieldAssignment[];
  readonly inputReference?: string | null;
}

export interface FlowRecordDelete extends FlowNode, Filtered {
  readonly object?: string | null;
  readonly inputReference?: string | null;
}

export interface FlowActionCall extends FlowNode {
  readonly actionName: string;
  readonly actionType: string;
  readonly inputParameters?: readonly NamedValue[];
  readonly outputParameters?: readonly OutputAssignment[];
  readonly storeOutputAutomatically?: boolean | null;
}

export interface FlowSubflow extends FlowNode {
  readonly flowName: string;
  readonly inputAssignments?: readonly NamedValue[];
  readonly outputAssignments?: readonly OutputAssignment[];
  readonly storeOutputAutomatically?: boolean | null;
}

export interface FlowCollectionProcessor extends FlowNode {
  readonly collectionProcessorType?: string | null;
  readonly elementSubtype?: string | null;
  readonly collectionReference: string;
  readonly assignNextValueToReference?: string | null;
  readonly conditionLogic?: string | null;
  readonly conditions?: readonly FlowCondition[];
  readonly formula?: string | null;
  readonly limit?: FlowValueRef | number | null;
  readonly sortOptions?: readonly { readonly sortField?: string | null; readonly sortOrder?: 'Asc' | 'Desc' | null; readonly doesPutEmptyStringAndNullFirst?: boolean | null }[];
}

export interface FlowTransform extends FlowNode {
  readonly dataType: string;
  readonly objectType?: string | null;
  readonly isCollection?: boolean | null;
  readonly transformValues?: readonly {
    readonly transformValueReference?: string | null;
    readonly transformValueActions?: readonly { readonly transformType: string; readonly outputFieldApiName?: string | null; readonly value?: FlowValueRef | null; readonly inputParameters?: readonly NamedValue[] }[];
  }[];
}

export interface FlowWait extends FlowNode {
  readonly elementSubtype?: string | null;
  readonly defaultConnector?: FlowConnector | null;
  readonly waitEvents?: readonly FlowWaitEvent[];
}

export interface FlowWaitEvent {
  readonly name: string;
  readonly label?: string | null;
  readonly eventType?: string | null;
  readonly conditionLogic?: string | null;
  readonly conditions?: readonly FlowCondition[];
  readonly connector?: FlowConnector | null;
  readonly inputParameters?: readonly NamedValue[];
  readonly offset?: number | null;
  readonly offsetUnit?: string | null;
  readonly resumeDate?: string | null;
  readonly resumeTime?: string | null;
  readonly resumeDateReference?: string | null;
}

export interface FlowCustomError extends FlowNode {
  readonly customErrorMessages?: readonly { readonly errorMessage: string; readonly isFieldError?: boolean | null; readonly fieldSelection?: string | null }[];
}

export interface FlowScreen extends FlowNode {
  readonly allowBack?: boolean | null;
  readonly allowFinish?: boolean | null;
  readonly allowPause?: boolean | null;
  readonly showHeader?: boolean | null;
  readonly showFooter?: boolean | null;
  readonly helpText?: string | null;
  readonly backButtonLabel?: string | null;
  readonly nextOrFinishButtonLabel?: string | null;
  readonly fields?: readonly FlowScreenField[];
}

export interface FlowVisibilityRule {
  readonly conditionLogic?: string | null;
  readonly conditions?: readonly FlowCondition[];
}

export interface FlowScreenField {
  readonly name: string;
  readonly fieldType: string;
  readonly fieldText?: string | null;
  readonly dataType?: string | null;
  readonly scale?: number | null;
  readonly helpText?: string | null;
  readonly isRequired?: boolean | null;
  readonly isReadOnly?: FlowValueRef | null;
  readonly isDisabled?: FlowValueRef | null;
  readonly defaultValue?: FlowValueRef | null;
  readonly defaultSelectedChoiceReference?: string | null;
  readonly choiceReferences?: readonly string[];
  readonly validationRule?: { readonly errorMessage: string; readonly formulaExpression: string } | null;
  readonly visibilityRule?: FlowVisibilityRule | null;
  readonly inputsOnNextNavToAssocScrn?: 'ResetValues' | 'UseStoredValues' | null;
  readonly extensionName?: string | null;
  readonly inputParameters?: readonly NamedValue[];
  readonly outputParameters?: readonly OutputAssignment[];
  readonly objectFieldReference?: string | null;
  /** Of a section (`RegionContainer`) and its columns (`Region`). */
  readonly fields?: readonly FlowScreenField[];
}

export interface FlowVariable {
  readonly name: string;
  readonly dataType: string;
  readonly objectType?: string | null;
  readonly isCollection?: boolean | null;
  readonly isInput?: boolean | null;
  readonly isOutput?: boolean | null;
  readonly scale?: number | null;
  readonly value?: FlowValueRef | null;
}

export interface FlowConstant { readonly name: string; readonly dataType: string; readonly value?: FlowValueRef | null }
export interface FlowFormula { readonly name: string; readonly dataType: string; readonly expression: string; readonly scale?: number | null }
export interface FlowTextTemplate { readonly name: string; readonly text: string; readonly isViewedAsPlainText?: boolean | null }
export interface FlowStage { readonly name: string; readonly label?: string | null; readonly isActive?: boolean | null; readonly stageOrder?: number | null }

export interface FlowChoice {
  readonly name: string;
  readonly choiceText: string;
  readonly dataType: string;
  readonly value?: FlowValueRef | null;
  readonly userInput?: { readonly isRequired?: boolean | null; readonly promptText?: string | null; readonly validationRule?: FlowScreenField['validationRule'] } | null;
}

/** A record choice set, a picklist choice set or a collection choice set. */
export interface FlowChoiceSet extends Filtered, Sorted {
  readonly name: string;
  readonly dataType: string;
  readonly object?: string | null;
  readonly displayField?: string | null;
  readonly valueField?: string | null;
  readonly picklistObject?: string | null;
  readonly picklistField?: string | null;
  readonly collectionReference?: string | null;
  readonly outputAssignments?: readonly OutputAssignment[];
}

export interface FlowScheduledPath {
  readonly name?: string | null;
  readonly label?: string | null;
  readonly connector?: FlowConnector | null;
  readonly pathType?: 'AsyncAfterCommit' | string | null;
  readonly timeSource?: 'RecordField' | 'RecordTriggerEvent' | null;
  readonly recordField?: string | null;
  readonly offsetNumber?: number | null;
  readonly offsetUnit?: 'Minutes' | 'Hours' | 'Days' | 'Months' | null;
}

export interface FlowStart extends Filtered {
  readonly connector?: FlowConnector | null;
  readonly object?: string | null;
  readonly triggerType?: 'RecordBeforeSave' | 'RecordAfterSave' | 'RecordBeforeDelete' | 'Scheduled' | string | null;
  readonly recordTriggerType?: 'Create' | 'Update' | 'CreateAndUpdate' | 'Delete' | null;
  readonly filterFormula?: string | null;
  readonly doesRequireRecordChangedToMeetCriteria?: boolean | null;
  readonly scheduledPaths?: readonly FlowScheduledPath[];
  readonly schedule?: { readonly frequency: 'Once' | 'Daily' | 'Weekdays' | 'Weekly'; readonly startDate: string; readonly startTime: string } | null;
}

export interface FlowBody {
  readonly label?: string | null;
  readonly description?: string | null;
  readonly processType: string;
  readonly status?: string | null;
  readonly triggerOrder?: number | null;
  readonly start?: FlowStart | null;
  readonly startElementReference?: string | null;
  readonly assignments?: readonly FlowAssignmentElement[];
  readonly decisions?: readonly FlowDecision[];
  readonly loops?: readonly FlowLoop[];
  readonly recordLookups?: readonly FlowRecordLookup[];
  readonly recordCreates?: readonly FlowRecordCreate[];
  readonly recordUpdates?: readonly FlowRecordUpdate[];
  readonly recordDeletes?: readonly FlowRecordDelete[];
  readonly recordRollbacks?: readonly FlowNode[];
  readonly actionCalls?: readonly FlowActionCall[];
  readonly subflows?: readonly FlowSubflow[];
  readonly collectionProcessors?: readonly FlowCollectionProcessor[];
  readonly transforms?: readonly FlowTransform[];
  readonly waits?: readonly FlowWait[];
  readonly customErrors?: readonly FlowCustomError[];
  readonly screens?: readonly FlowScreen[];
  readonly variables?: readonly FlowVariable[];
  readonly constants?: readonly FlowConstant[];
  readonly formulas?: readonly FlowFormula[];
  readonly textTemplates?: readonly FlowTextTemplate[];
  readonly stages?: readonly FlowStage[];
  readonly choices?: readonly FlowChoice[];
  readonly dynamicChoiceSets?: readonly FlowChoiceSet[];
}

/** The lists of a body that hold elements of the canvas, with the name Flow Builder shows. */
export const ELEMENT_KINDS = {
  assignments: 'Assignment', decisions: 'Decision', loops: 'Loop', recordLookups: 'Get Records', recordCreates: 'Create Records',
  recordUpdates: 'Update Records', recordDeletes: 'Delete Records', recordRollbacks: 'Roll Back Records', actionCalls: 'Action',
  subflows: 'Subflow', collectionProcessors: 'Collection', transforms: 'Transform', waits: 'Wait', customErrors: 'Custom Error',
  screens: 'Screen',
} as const;
export type ElementKind = keyof typeof ELEMENT_KINDS;

export type ElementOf<K extends ElementKind> = NonNullable<FlowBody[K]>[number];
export type FlowElement = { [K in ElementKind]: { readonly kind: K; readonly node: ElementOf<K> } }[ElementKind];

export const RESOURCE_KINDS = {
  variables: 'Variable', constants: 'Constant', formulas: 'Formula', textTemplates: 'Text Template', stages: 'Stage', choices: 'Choice',
  dynamicChoiceSets: 'Choice Set',
} as const;
export type ResourceKind = keyof typeof RESOURCE_KINDS;
export type ResourceOf<K extends ResourceKind> = NonNullable<FlowBody[K]>[number];
export type FlowResource = { [K in ResourceKind]: { readonly kind: K; readonly node: ResourceOf<K> } }[ResourceKind];
