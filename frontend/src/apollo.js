import { ApolloClient, InMemoryCache, createHttpLink, split } from '@apollo/client/core'
import { GraphQLWsLink } from '@apollo/client/link/subscriptions'
import { createClient } from 'graphql-ws'
import { getMainDefinition } from '@apollo/client/utilities'

const httpLink = createHttpLink({
  uri: '/graphql'
})

const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
const wsLink = new GraphQLWsLink(createClient({
  url: `${wsProtocol}//${window.location.host}/graphql`
}))

const splitLink = split(
  ({ query }) => {
    const definition = getMainDefinition(query)
    return (
      definition.kind === 'OperationDefinition' &&
      definition.operation === 'subscription'
    )
  },
  wsLink,
  httpLink
)

const cache = new InMemoryCache()

export const apolloClient = new ApolloClient({
  link: splitLink,
  cache
})

export const apolloProvider = {
  install(app) {
    app.config.globalProperties.$apollo = apolloClient
    app.provide('apollo', apolloClient)
  }
}
