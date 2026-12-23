import type { ComponentCallback, ComponentState } from './component';
import type { AppContext, Context } from './context';
import type { Events, EventStore } from './event-store';
import type { Hook } from './hook';
import type { LoaderArguments, LoaderCallback, LoaderList } from './loader';

class App {
  private readonly loaders: Map<string, LoaderArguments>;

  private readonly components: Map<HTMLElement, ComponentState>;

  private readonly eventStore: EventStore;

  readonly context: AppContext;

  constructor(components: LoaderList = {}) {
    this.loaders = new Map();
    this.components = new Map();
    this.eventStore = App.createEventStore();
    this.context = {
      app: this,
      dispatchEvent: this.eventStore.dispatch,
      useEventHistory: this.eventStore.history,
    };

    this.add(components);
  }

  private static createEventStore(): EventStore {
    const list: Events[] = [];

    return {
      list,
      dispatch: (type, payload) => {
        list.push([type.toString(), payload]);

        document.dispatchEvent(new CustomEvent(type.toString(), { detail: payload }));
      },
      history: (fn, filter) => {
        const events = filter
          ? list.filter(([event]) =>
              Array.isArray(filter) ? filter.includes(event) : filter === event,
            )
          : list;

        fn(events);
      },
    };
  }

  private static createHook(): Hook {
    const list: (() => void)[] = [];

    return {
      list,
      addListener(fn) {
        list.push(fn);
      },
      run() {
        list.forEach((fn) => {
          fn();
        });
      },
    };
  }

  private getComponentContext({ mounted, triggered }: { mounted: Hook; triggered: Hook }): Context {
    return {
      ...this.context,
      onTriggered: triggered.addListener,
      onMounted: mounted.addListener,
    };
  }

  private initializeComponent(
    element: HTMLElement,
    component: ComponentCallback,
    context: Context,
    mounted: Hook,
  ): void {
    component(element, context);

    this.components.set(element, 'mounted');
    mounted.run();
  }

  private createComponent(element: HTMLElement, args: LoaderArguments): void {
    const mounted = App.createHook();
    const triggered = App.createHook();
    const context = this.getComponentContext({ mounted, triggered });

    this.components.set(element, 'created');

    if (Array.isArray(args)) {
      const events = Array.isArray(args[0]) ? args[0] : [args[0]];
      const component = args[1];

      let loading: Promise<void> | undefined;

      const loadComponent = async () => {
        let module: Awaited<ReturnType<typeof component>>;

        try {
          module = await component();
        } catch (error) {
          // Let a later trigger retry the import
          loading = undefined;
          throw error;
        }

        this.initializeComponent(element, module.default, context, mounted);
      };

      const mountComponent = async () => {
        if (this.components.get(element) === 'created') {
          // Triggers arriving while the import is in flight share the same load
          loading ??= loadComponent();
          await loading;
        }

        triggered.run();
      };

      const executeCustomLoader = (event: LoaderCallback | string) => {
        if (typeof event === 'function') {
          event({ node: element, ...context }, mountComponent);
        } else {
          element.addEventListener(event, mountComponent);
        }
      };

      events.forEach(executeCustomLoader);
    } else {
      this.initializeComponent(element, args, context, mounted);
      triggered.run();
    }
  }

  add(components: LoaderList = {}): void {
    Object.keys(components).forEach((key) => {
      const component = components[key];

      if (component) {
        this.loaders.set(key, component);
      }
    });
  }

  mount(root: HTMLElement | Document = document): void {
    const elements = root.querySelectorAll<HTMLElement>('[data-component]');

    elements.forEach(async (element) => {
      // Check if component is already mounted
      if (this.components.has(element)) {
        return;
      }

      // Check if loader exists
      const loader = this.loaders.get(<string>element.dataset.component);
      if (!loader) {
        return;
      }

      this.createComponent(element, loader);
    });
  }
}

export default App;
