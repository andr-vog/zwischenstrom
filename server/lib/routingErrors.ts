/** There is no drivable route between the points. */
export class NoRouteError extends Error {}

/** No routing service gave a usable answer. The message is shown to the user. */
export class RoutingUnavailableError extends Error {
  constructor(cause: unknown) {
    super(
      'Der Routing-Dienst antwortet gerade nicht. Bitte in ein paar Minuten erneut versuchen.',
      { cause },
    );
    this.name = 'RoutingUnavailableError';
  }
}
