import type {
    RuntimeAttachments,
    CaptureMode,
    DuplicateExecutionControl,
    TestAnnotationsInput,
    TestControlsInput,
    TestNode,
    TestScope
} from '../engine/test-backbone.entry-point.ts';
import type {
    DefinedOutputRenderer,
    DefinedReporter
} from '../engine/engine.entry-point.ts';
import type {
    ResourceContext,
    ResourceMap,
    RuntimeGraph,
    RuntimeScopeContext
} from '../resources/resource-composition.entry-point.ts';

export type AuthoringAnnotations = {
    readonly ownership?: readonly string[];
    readonly tags?: readonly string[];
};

export type AuthoringControls = {
    readonly capture?: CaptureMode;
    readonly duplicateExecution?: DuplicateExecutionControl;
    readonly timeoutMilliseconds?: number;
};

type EmptyResources = Readonly<Record<string, never>>;
type EmptyMappedScope = Readonly<Record<string, never>>;
export type ReservedScopeKey = keyof TestScope | 'attachments' | 'collect' | 'parameters' | 'resources' | 'runtimes';
type FacadeMappedScopeConflict<MappedScope extends Readonly<Record<string, unknown>>> = Extract<
    keyof MappedScope,
    ReservedScopeKey
>;
type ValidFacadeMappedScope<MappedScope extends Readonly<Record<string, unknown>>> =
    FacadeMappedScopeConflict<MappedScope> extends never ? MappedScope
        : MappedScope & Readonly<Record<FacadeMappedScopeConflict<MappedScope>, never>>;
type FacadeRuntimeScope<Runtime, Scope extends TestScope> = Runtime extends RuntimeGraph
    ? Scope & { readonly attachments: RuntimeAttachments; readonly runtimes: RuntimeScopeContext<Runtime>; }
    : Scope;
type FacadeResourceMapScope<Resources extends ResourceMap, Scope extends TestScope> = keyof Resources extends never
    ? Scope
    : Scope & { readonly attachments: RuntimeAttachments; readonly resources: ResourceContext<Resources>; };
type FacadeResourceScope<Resources, Scope extends TestScope> = Resources extends ResourceMap
    ? FacadeResourceMapScope<Resources, Scope>
    : Scope;
type FacadeMappedScope<
    MappedScope extends Readonly<Record<string, unknown>>,
    Scope extends TestScope
> = keyof MappedScope extends never ? Scope : MappedScope & Scope;
type FacadeBaseScope<
    Runtime extends RuntimeGraph | null,
    Resources extends ResourceMap
> = FacadeResourceScope<Resources, FacadeRuntimeScope<Runtime, TestScope>>;

export type FacadeScope<
    Runtime extends RuntimeGraph | null,
    Resources extends ResourceMap,
    MappedScope extends Readonly<Record<string, unknown>>
> = FacadeMappedScope<MappedScope, FacadeBaseScope<Runtime, Resources>>;

export type FacadeMapScope<
    Runtime extends RuntimeGraph | null,
    Resources extends ResourceMap,
    MappedScope extends Readonly<Record<string, unknown>>
> = (scope: FacadeBaseScope<Runtime, Resources>) => ValidFacadeMappedScope<MappedScope>;

export type TestFacadeDefinition<
    Runtime extends RuntimeGraph | null = null,
    Resources extends ResourceMap = EmptyResources,
    MappedScope extends Readonly<Record<string, unknown>> = EmptyMappedScope
> = {
    readonly annotations?: AuthoringAnnotations;
    readonly controls?: AuthoringControls;
    readonly mapScope?: FacadeMapScope<Runtime, Resources, MappedScope>;
    readonly resources?: Resources;
    readonly runtime?: Runtime;
};

export type ReadTestFacadeDefinitionResult = {
    readonly annotations: TestAnnotationsInput;
    readonly controls: TestControlsInput;
    readonly mapScope: ((scope: TestScope) => Readonly<Record<string, unknown>>) | null;
    readonly resources: ResourceMap | null;
    readonly runtime: RuntimeGraph | null;
};

export type RunIfMainRootOptions = {
    readonly annotations?: AuthoringAnnotations;
    readonly controls?: AuthoringControls;
    readonly title: string;
};

export type RunIfMainOptions = {
    readonly outputRenderer?: DefinedOutputRenderer;
    readonly reporters?: readonly DefinedReporter[];
    readonly root?: RunIfMainRootOptions;
};

export type RunIfMain = (
    meta: Readonly<ImportMeta>,
    testNode: TestNode,
    options?: RunIfMainOptions
) => Promise<void>;

const captureModeValues: readonly CaptureMode[] = [ 'buffered', 'live' ] as const;
const knownCaptureModes: ReadonlySet<unknown> = new Set(captureModeValues);
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRecord(value: unknown, message: string): Readonly<Record<string, unknown>> {
    if (!isRecord(value)) {
        throw new TypeError(message);
    }

    return value;
}

function isCaptureMode(value: unknown): value is CaptureMode {
    return typeof value === 'string' && knownCaptureModes.has(value);
}

function readStringArray(value: unknown, field: string): readonly string[] {
    if (!Array.isArray(value)) {
        throw new TypeError(`Annotation field "${field}" must be an array.`);
    }

    const items: string[] = [];

    for (const item of value) {
        if (typeof item !== 'string' || item.trim().length === 0) {
            throw new TypeError(`Annotation field "${field}" must contain non-empty strings.`);
        }

        items.push(item);
    }

    return items;
}

function readCapture(value: unknown): CaptureMode {
    if (!isCaptureMode(value)) {
        throw new TypeError('Control field "capture" contains an unknown value.');
    }

    return value;
}

function readDuplicateExecution(value: unknown): DuplicateExecutionControl {
    if (value !== 'forbidden' && value !== 'idempotent') {
        throw new TypeError('Control field "duplicateExecution" contains an unknown value.');
    }

    return value;
}

function readTimeoutMilliseconds(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError('Control field "timeoutMilliseconds" must be a finite number.');
    }

    return value;
}

export function readAuthoringAnnotations(value: unknown): TestAnnotationsInput {
    const annotations = readRecord(value, 'Test node annotations must be an object.');

    return {
        ...Object.hasOwn(annotations, 'ownership')
            ? { ownership: readStringArray(annotations.ownership, 'ownership') }
            : {},
        ...Object.hasOwn(annotations, 'tags') ? { tags: readStringArray(annotations.tags, 'tags') } : {}
    };
}

export function readAuthoringControls(value: unknown): TestControlsInput {
    const controls = readRecord(value, 'Test node controls must be an object.');

    return {
        ...Object.hasOwn(controls, 'capture') ? { capture: readCapture(controls.capture) } : {},
        ...Object.hasOwn(controls, 'duplicateExecution')
            ? { duplicateExecution: readDuplicateExecution(controls.duplicateExecution) }
            : {},
        ...Object.hasOwn(controls, 'timeoutMilliseconds')
            ? { timeoutMilliseconds: readTimeoutMilliseconds(controls.timeoutMilliseconds) }
            : {}
    };
}

function dataField<Data extends TestAnnotationsInput | TestControlsInput, Field extends keyof Data>(
    data: Data,
    field: Field
): Data[Field] | undefined {
    return Object.hasOwn(data, field) ? data[field] : undefined;
}

function mergedStringSet<Field extends 'ownership' | 'tags'>(
    facadeAnnotations: TestAnnotationsInput,
    nodeAnnotations: TestAnnotationsInput,
    field: Field
): TestAnnotationsInput[Field] | undefined {
    const facadeValues = dataField(facadeAnnotations, field);
    const nodeValues = dataField(nodeAnnotations, field);

    if (facadeValues !== undefined && nodeValues !== undefined) {
        return Array.from(new Set([ ...facadeValues, ...nodeValues ]));
    }

    return nodeValues ?? facadeValues;
}

function mergedCapture(
    facadeControls: TestControlsInput,
    nodeControls: TestControlsInput
): TestControlsInput['capture'] | undefined {
    return dataField(nodeControls, 'capture') ?? dataField(facadeControls, 'capture');
}

function mergedDuplicateExecution(
    facadeControls: TestControlsInput,
    nodeControls: TestControlsInput
): TestControlsInput['duplicateExecution'] | undefined {
    return dataField(nodeControls, 'duplicateExecution') ?? dataField(facadeControls, 'duplicateExecution');
}

function mergedTimeoutMilliseconds(
    facadeControls: TestControlsInput,
    nodeControls: TestControlsInput
): TestControlsInput['timeoutMilliseconds'] | undefined {
    return dataField(nodeControls, 'timeoutMilliseconds') ?? dataField(facadeControls, 'timeoutMilliseconds');
}

export function createAuthoringAnnotations(
    facadeAnnotations: TestAnnotationsInput,
    nodeAnnotations: TestAnnotationsInput
): TestAnnotationsInput {
    const ownership = mergedStringSet(facadeAnnotations, nodeAnnotations, 'ownership');
    const tags = mergedStringSet(facadeAnnotations, nodeAnnotations, 'tags');

    return {
        ...ownership === undefined ? {} : { ownership },
        ...tags === undefined ? {} : { tags }
    };
}

export function createAuthoringControls(
    facadeControls: TestControlsInput,
    nodeControls: TestControlsInput
): TestControlsInput {
    const capture = mergedCapture(facadeControls, nodeControls);
    const duplicateExecution = mergedDuplicateExecution(facadeControls, nodeControls);
    const timeoutMilliseconds = mergedTimeoutMilliseconds(facadeControls, nodeControls);

    return {
        ...capture === undefined ? {} : { capture },
        ...duplicateExecution === undefined ? {} : { duplicateExecution },
        ...timeoutMilliseconds === undefined ? {} : { timeoutMilliseconds }
    };
}
